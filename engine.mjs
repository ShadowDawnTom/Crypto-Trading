import { dualIds, dualOrder } from './dual.mjs'

// 模拟账户只做这四个币的现货，轮动涨幅相同也按这个顺序选取。
const symbols = ['BTC', 'ETH', 'SOL', 'BNB']
const period = 4 * 60 * 60 * 1000
// 压力测试同时加倍两项成本，实际模拟账户始终使用标准费率。
const normalCost = { feeRate:0.001, slippage:0.0005 }
const stressCost = { feeRate:0.002, slippage:0.001 }
const exposureLimit = 0.30

// 与回测、模拟账户共用同一策略编号。除定时调仓外，所有策略每根收盘都检查止损。
export const strategies = [
  {
    id: 'trend', name: '均线趋势',
    rule: 'MA20 > MA60 > MA120 且收盘站上 MA20 时买入，收盘跌破 MA60 时卖出。',
    risk: '震荡时可能反复进出，均线转向有滞后。'
  },
  {
    id: 'donchian', name: '唐奇安突破',
    rule: '收盘突破此前 55 根最高价时买入，跌破此前 20 根最低价时卖出。',
    risk: '假突破可能带来连续亏损。'
  },
  {
    id: 'reversion', name: '布林回归',
    rule: '收盘跌破布林下轨（20 根、2 倍标准差）且 RSI14 < 30 时买入，回到中轨或满 12 根卖出。',
    risk: '持续下跌时价格可能长期偏离中轨。'
  },
  {
    id: 'rotation', name: '周度轮动',
    rule: '每周一 UTC 00:00 从站上 MA120 且近 42 根上涨的币中持有涨幅第一名，无符合者空仓。',
    risk: '单币集中持仓，周内排名反转时调整较慢。'
  },
  {
    id: 'momentum', name: '绝对动量',
    rule: '每天 UTC 00:00 逐币检查，近 84 根涨幅为正且收盘站上 MA120 则持有，否则卖出。',
    risk: '行情快速反转时可能错过离场时机。'
  }
]

// 新实验独立于旧排名，防止重启时改变原盘入选的三个策略。
export const experiments = [
  { id:'confirm', name:'双周期动量', rule:'每天要求 7 日、14 日涨幅同时为正，且价格站上 MA120。' },
  { id:'slow', name:'20 日动量', rule:'每天要求 20 日涨幅为正，且价格站上 MA120。' },
  { id:'leaders', name:'每日双强', rule:'每天在 14 日上涨且站上 MA120 的币中，持有涨幅前两名。' },
  { id:'weeklyPair', name:'周度双强', rule:'每周一在 14 日上涨且站上 MA120 的币中，持有涨幅前两名。' }
]

// 单独列出本轮候选，不改变旧版九选三或早期账本的策略顺序。
export const variants = [
  { id:'cluster',name:'双均线 · 密集突破' },
  { id:'pullback',name:'双均线 · 首次回踩' },
  { id:'multi',name:'双均线 · 4H 趋势 + 1H 入场' },
  { id:'strongBreak',name:'双强突破' },
  { id:'alignedPair',name:'六线双强' },
  { id:'slowPair',name:'20 日双强' },
  { id:'quality',name:'顺势双强' },
  { id:'efficiency',name:'效率双强' }
]
const newPairs = ['slowPair','quality','efficiency','alignedPair']

/** 按策略编号和 USDT 本金创建独立空仓账户，可直接用 JSON 保存和恢复。 */
export function createAccount(id, capital) {
  if (![...strategies,...experiments,...variants].some(strategy => strategy.id === id)) throw new RangeError('未知策略')
  if (!Number.isFinite(capital) || capital <= 0) throw new RangeError('本金必须为正数')
  return { id, capital, cash: capital, positions: {}, lastT: null }
}

function price(value) {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError('缺少有效行情价格')
  return value
}

// 成交前按开盘价检查仓位，展示净值时按收盘价计价。未成交时不预扣卖出费用。
function marketValue(account, bar, column) {
  return Object.entries(account.positions).reduce((sum, [symbol, position]) =>
    sum + position.qty * price(bar[symbol]?.[column]), 0)
}

/** 返回给定 K 线收盘时的现金与持仓市值之和，不改动账户。 */
export function equity(account, bar) {
  return account.cash + marketValue(account, bar, 3)
}

// 相等的报价做均值时可能出现浮点尾差，不能让横盘误触发突破。
function above(a, b) {
  return a - b > Math.max(Math.abs(a), Math.abs(b)) * 1e-12
}

function mean(values, n) {
  return values.slice(-n).reduce((sum, value) => sum + value, 0) / n
}

/**
 * 用固定的 121 根收盘价计算 Wilder RSI14，先平均前 14 次涨跌再递推。
 * 固定预热长度让滚动窗口恢复后的计算与原回测相同，完全横盘返回中性值。
 */
function rsi(closes) {
  let up = 0
  let down = 0
  for (let i = 1; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1]
    const n = Math.min(i, 14)
    up += (Math.max(0, delta) - up) / n
    down += (Math.max(0, -delta) - down) / n
  }
  return up + down ? 100 * up / (up + down) : 50
}

/**
 * 按已收盘窗口和本次开盘时间评估单币，返回入场、离场原因或轮动候选涨幅。
 * 无信号用空对象表示。止损优先，即使恰逢调仓也不在同一根回补。
 */
function signal(account, symbol, bars, t) {
  const position = account.positions[symbol]
  const closes = bars.map(bar => price(bar[symbol]?.[3]))
  const close = closes.at(-1)
  if (position && !above(close, position.price * 0.95)) return { sell: '收盘较入场价下跌至少 5%' }
  if (dualIds.includes(account.id)) return dualOrder(account.id,position,bars.at(-1).cues?.[symbol],close)

  // 仅供独立对照账户使用，不改变原账本。保护价按收盘判断，跳空仍可能亏损。
  if (account.guard && position && position.protected && close <= position.price * 1.01) {
    return { sell: '浮盈保护触发' }
  }

  if (account.id === 'trend') {
    const fast = mean(closes, 20)
    const middle = mean(closes, 60)
    if (above(middle, close)) return { sell: '收盘跌破 MA60' }
    if (above(close, fast) && above(fast, middle) && above(middle, mean(closes, 120))) {
      return { buy: '均线多头排列且收盘站上 MA20' }
    }
  } else if (account.id === 'donchian' || account.id === 'strongBreak') {
    // 通道必须排除发出信号的那根，否则收盘价无法超过自身最高价。
    const high = Math.max(...bars.slice(-56, -1).map(bar => price(bar[symbol]?.[1])))
    const low = Math.min(...bars.slice(-21, -1).map(bar => price(bar[symbol]?.[2])))
    if (above(close, high)) {
      // 先比较四币的 14 日表现，再判断是否突破，不用本根的收盘或未来排名。
      if (account.id === 'strongBreak') {
        const momentum = s => bars.at(-1)[s][3] / bars.at(-85)[s][3]
        const top = symbols.slice().sort((a,b)=>momentum(b)-momentum(a)).slice(0,2)
        if (!top.includes(symbol) || momentum(symbol) <= 1) return {}
        return { buy:'14 日涨幅前二且突破 55 根高点' }
      }
      return { buy: '突破前 55 根最高价' }
    }
    if (above(low, close)) return { sell: '跌破前 20 根最低价' }
  } else if (account.id === 'reversion') {
    const mid = mean(closes, 20)
    if (position && t - position.t >= 12 * period) return { sell: '已持有 12 根' }
    if (!above(mid, close)) return { sell: '收盘回到布林中轨' }
    const variance = closes.slice(-20).reduce((sum, value) => sum + (value - mid) ** 2, 0) / 20
    if (above(mid - 2 * Math.sqrt(variance), close) && rsi(closes) < 30) {
      return { buy: '跌破布林下轨且 RSI14 低于 30' }
    }
  } else if (newPairs.includes(account.id)) {
    if (t % (6 * period)) return {}
    const quality = account.id === 'quality'
    const start = closes.at(quality || account.id === 'alignedPair' ? -85 : -121)
    if (account.id === 'alignedPair') {
      const cue = bars.at(-1).cues?.[symbol]
      if (!cue) throw Error('六线双强缺少趋势数据')
      if (!cue.bull) return { sell:'不再满足六线多头条件' }
    }
    const long = mean(closes,120)
    if (!above(close,start) || !above(close,long) || (quality && !above(mean(closes,60),long))) return { sell:'未满足双强趋势条件' }
    if (account.id === 'efficiency') {
      // 用实际走过的价格距离衡量同样的涨幅，减少剧烈来回震荡的币排到最前。
      const path = closes.slice(1).reduce((sum,v,i)=>sum + Math.abs(v-closes[i]),0)
      return { score:(close-start)/path }
    }
    return { score:close/start-1 }
  } else if (account.id === 'rotation' || account.id === 'momentum' || experiments.some(s => s.id === account.id)) {
    const weekly = account.id === 'rotation' || account.id === 'weeklyPair'
    // t 是上一根的收盘时刻，同时是本次成交的开盘时刻，统一按 UTC 判断。
    if (t % (6 * period) || (weekly && new Date(t).getUTCDay() !== 1)) return {}
    const start = closes.at(account.id === 'rotation' ? -43 : account.id === 'slow' ? -121 : -85)
    if (!above(close, start) || !above(close, mean(closes, 120))) return { sell: '不再满足动量条件' }
    if (account.id === 'confirm') return above(close, closes.at(-43)) ? { buy:'7 日和 14 日均上涨且站上 MA120' } : { sell:'7 日动量转弱' }
    if (account.id === 'slow') return { buy:'20 日上涨且站上 MA120' }
    return account.id === 'momentum' ? { buy:'近 84 根上涨且站上 MA120' } : { score:close / start - 1 }
  } else {
    throw new RangeError('未知策略')
  }
  return {}
}

/**
 * 按历史数组下标推进到指定的开盘，原地更新账户，返回当次成交列表。
 * 需要连续 121 根已收盘 K 线和本次开盘价。双均线需提前生成信号，只有 multi 使用小时线。
 * 历史窗口可随时间滚动，账户只保存绝对时间。双倍成本只用于独立回放，不能中途切换。
 */
export function step(account, history, index, stress = false) {
  const { feeRate, slippage } = stress ? stressCost : normalCost
  if (!Number.isInteger(index) || index < 121 || index >= history.length) throw new RangeError('行情历史不足')
  const bar = history[index]
  const t = bar.t
  const stride = account.id === 'multi' ? period / 4 : period
  if (!Number.isSafeInteger(t) || t % stride) throw new RangeError('开盘时间未对齐策略周期')
  if (account.lastT === t) return []
  if (account.lastT != null && t < account.lastT) throw new RangeError('无法倒序推进账户')
  const bars = history.slice(index - 121, index)
  if (bars.some((row, i) => row.t !== t - (121 - i) * stride)) throw new RangeError('策略行情不连续')

  // 所有币先统一读取上一根及之前的数据，再校验开盘价，防止缺行情时只处理了部分仓位。
  const orders = symbols.map(symbol => ({
    symbol, open: price(bar[symbol]?.[0]), ...signal(account, symbol, bars, t)
  }))
  // 当前信号已处理完，再启用后续 K 线的保护。不能拿入场之前的涨幅算浮盈。
  if (account.guard) {
    for (const [s, p] of Object.entries(account.positions)) {
      if (bars.at(-1)[s][3] >= p.price * 1.02) p.protected = true
    }
  }
  const candidates = orders.filter(order => order.score != null).sort((a, b) => b.score - a.score)
  const pair = account.id === 'leaders' || account.id === 'weeklyPair' || newPairs.includes(account.id)
  for (const order of candidates) {
    if (pair) {
      if (candidates.indexOf(order) < 2) order.buy = account.id === 'efficiency' ? '20 日上涨效率前二' :
        account.id === 'slowPair' ? '20 日涨幅前二' : '14 日涨幅前二'
      else order.sell = '退出涨幅前二'
    } else if (order === candidates[0]) order.buy = '周度轮动涨幅第一'
    else order.sell = '周度轮动换仓'
  }

  // 先卖后买，周度换仓可以使用卖出所得。滑点计入成交价，手续费另从现金中扣除。
  const trades = []
  for (const { symbol, open, sell } of orders) {
    const position = account.positions[symbol]
    if (!sell || !position) continue
    const qty = position.qty
    const price = open * (1 - slippage)
    const fee = price * qty * feeRate
    const proceeds = price * qty - fee
    const pnl = proceeds - position.price * qty * (1 + feeRate)
    account.cash += proceeds
    delete account.positions[symbol]
    trades.push({ t, symbol, side: 'sell', price, qty, fee, reason: sell, pnl })
  }

  // 只看前一根已经确认的 BTC 收盘，不用本根的最高、最低或收盘决定入场。
  const allow = !account.guard || above(bars.at(-1).BTC[3], mean(bars.map(row => row.BTC[3]), 120))
  // 突破或回踩在下一根跳空失效时放弃开仓，风险距离按实际模拟买入价计算。
  const buys = orders.filter(order => allow && order.buy && !account.positions[order.symbol] &&
    (order.level == null || order.open > order.level))
  if (buys.length) {
    // 同时入场时平分剩余额度，已有仓位不追买，也不因浮盈超过上限被动减仓。
    const held = marketValue(account, bar, 0)
    const net = account.cash + held
    const limit = exposureLimit / (account.id === 'rotation' ? 1 : pair ? 2 : symbols.length)
    const amount = Math.min(net * limit, (net * exposureLimit - held) / buys.length,
      account.cash / (1 + feeRate) / buys.length)
    if (amount > 0) {
      for (const { symbol, open, buy, stop, retest } of buys) {
        const price = open * (1 + slippage)
        const qty = amount / price
        const fee = amount * feeRate
        account.cash -= amount + fee
        account.positions[symbol] = { qty, price, t }
        if (stop != null) {
          const floor = Math.max(stop,price * 0.95)
          Object.assign(account.positions[symbol],{ stop:floor, retest, target:price + 3 * (price-floor) })
        }
        trades.push({ t, symbol, side: 'buy', price, qty, fee, reason: buy })
      }
    }
  }
  account.lastT = t
  return trades
}

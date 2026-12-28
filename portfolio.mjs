import { createAccount, step, equity, strategies } from './engine.mjs'
import { hour, universe } from './assets.mjs'
import { attribution } from './attribution.mjs'

const period = 4 * hour
const capital = 1_000_000
const amounts = [333333.34, 333333.33, 333333.33]

/** 从本金起算收盘净值序列的区间收益与峰谷回撤，亏损和回撤为负百分数。 */
function metrics(values) {
  let peak = values[0]
  let dd = 0
  for (const v of values) {
    peak = Math.max(peak, v)
    dd = Math.min(dd, 100 * (v / peak - 1))
  }
  return { ret: 100 * (values.at(-1) / values[0] - 1), dd, net: values.at(-1) }
}

/**
 * 每段都从现金开始，只把段前数据用于预热。返回每根收盘净值和交易统计。
 * 末尾仓位按市价估值，未模拟强制清仓，和正在运行的账户口径一致。
 */
function replay(id, bars, from, to, initial = capital) {
  const a = createAccount(id, initial)
  const values = [initial]
  let sells = 0
  let wins = 0
  let fees = 0
  for (let i = from; i < to; i++) {
    for (const fill of step(a, bars, i)) {
      fees += fill.fee
      if (fill.side === 'sell') {
        sells++
        if (fill.pnl > 0) wins++
      }
    }
    values.push(equity(a, bars[i]))
  }
  return { ...metrics(values), sells, wins, fees, values }
}

// 只按较早的 550 天评分，回撤每多 1 个百分点扣 1.5 分。末段 180 天禁止参与排名。
export function rank(bars, split) {
  return strategies.map(strategy => {
    const { values, ...train } = replay(strategy.id, bars, 150, split)
    return { ...strategy, train, score: train.ret + 1.5 * train.dd }
  }).sort((a, b) => b.score - a.score)
}

/**
 * 对固定的两年样本做一次时间切分，返回五组结果及入选组合的留出期曲线。
 * 对照为初始 30% 买入 BTC 后持有，剩余现金无利息，买入费率和滑点相同。
 */
export function study(bars) {
  const split = 150 + 550 * 6
  if (bars.length !== split + 180 * 6) throw Error('回测需要完整两年及 150 根预热')
  const rows = rank(bars, split)
  const combined = Array(bars.length - split + 1).fill(0)
  for (const [n, row] of rows.entries()) {
    const { values, ...test } = replay(row.id, bars, split, bars.length, amounts[n] ?? amounts[2])
    row.test = test
    if (n < 3) values.forEach((v, i) => { combined[i] += v })
  }
  const btcQty = capital * 0.30 / (bars[split].BTC[0] * 1.0005)
  const btc = [capital, ...bars.slice(split).map(b => capital * (1 - 0.30 * 1.001) + b.BTC[3] * btcQty)]
  const daily = values => values.filter((_, i) => !(i % 6)).map(v => (v / capital - 1) * 100)
  return {
    start: bars[150].t, split: bars[split].t, end: bars.at(-1).t + period, rows,
    combined: { ...metrics(combined), series: daily(combined) },
    btc: { ...metrics(btc), series: daily(btc) }
  }
}

/**
 * 并排回放原组合和保护版。每段都独立建账，合并四小时净值后计算回撤。
 * 前 150 根仅预热，胜率只统计扣除双边成本后的平仓，不归入正在运行的账本。
 */
export function contrast(bars, ids) {
  if (ids.length !== 3 || new Set(ids).size !== 3 || bars.length <= 150) throw Error('对照需要三种不同策略及充足历史')
  const runs = [false, true].map(guard => backtest(bars, ids, guard))
  return { start: bars[150].t, end: bars.at(-1).t + period, runs }
}

/** 单策略和三等份组合共用同一撮合逻辑。压力测试从零仓位重跑，成本会改变入场价和退出时间。 */
export function backtest(bars, ids, guard, stress = false) {
  if (![1,3].includes(ids.length) || new Set(ids).size !== ids.length || bars.length <= 150 ||
      bars.at(-1).t + period > Date.now()) throw Error('回测需要独立策略和已收盘的历史')
  const accounts = ids.map((id, i) => ({ ...createAccount(id, ids.length === 1 ? capital : amounts[i]), guard }))
  let wins = 0, exits = 0, exposure = 0, fees = 0
  const values = [capital]
  for (let i = 150; i < bars.length; i++) {
    let net = 0, cash = 0
    for (const a of accounts) {
      for (const fill of step(a, bars, i, stress)) {
        fees += fill.fee
        if (fill.side === 'sell') {
          exits++
          if (fill.pnl > 0) wins++
        }
      }
      cash += a.cash
      net += equity(a, bars[i])
    }
    values.push(net)
    exposure += 1 - cash / net
  }
  return { guard, ...metrics(values), wins, exits, fees, winRate: exits ? wins * 100 / exits : null,
    exposure: 100 * exposure / (values.length - 1), series: values.filter((_, i) => i % 6 === 0).map(v => (v / capital - 1) * 100) }
}

/**
 * 仅首次初始化三份独立本金。首笔用启动时新报价，不能倒填为数小时前的开盘价。
 * 从下一根起按开盘价撮合。guard 只用于新建实验账户，已运行的账本按原有规则延续。
 */
export function advance(previous, bars, ids, now, guard = false) {
  if (ids.length !== 3 || new Set(ids).size !== 3) throw Error('需要三种不同策略')
  const current = Math.floor(now / period) * period
  if (bars.at(-1)?.t !== current || bars.length < 122) throw Error('模拟行情未对齐')
  const book = previous ? structuredClone(previous) : {
    start: now, capital, accounts: ids.map((id, i) => {
      const account = createAccount(id, amounts[i])
      if (guard) account.guard = true
      return account
    }),
    trades: [], curve: [[now, capital]], last: current - period
  }
  validateBook(book, ids, previous ? book.last : null)
  if (book.last < bars[120].t || book.last > current) throw Error('账本时间与历史数据不符')
  for (let i = 121; i < bars.length; i++) {
    const bar = bars[i]
    if (bar.t <= book.last) continue
    if (bar.t !== book.last + period) throw Error('不能跳过账本时段')
    const ts = previous ? bar.t : now
    if (previous) {
      const total = book.accounts.reduce((sum, a) => sum + equity(a, bars[i - 1]), 0)
      book.curve.push([bar.t, total])
    }
    let input = bars
    if (!previous) {
      // 此刻只能以启动时可见的最新价入账，信号仍取前一根已经收盘的 K 线。
      const quote = { t: current }
      for (const s of universe) quote[s] = [bar[s][3]]
      input = bars.slice()
      input[i] = quote
    }
    for (const a of book.accounts) {
      for (const fill of step(a, input, i)) {
        book.trades.push({ ...fill, id: a.id, t: ts, mode: !previous ? '启动' : now - bar.t > 120000 ? '补算' : '模拟' })
      }
    }
    book.last = bar.t
  }
  return book
}

// 即使 JSON 能解析也必须核对本金、持仓和现金，避免把损坏的状态写进下一期。
export function validateBook(book, ids, last = book.last) {
  if (!Number.isSafeInteger(book.last) || book.last % period || book.capital !== capital ||
      !Array.isArray(book.trades) || !book.curve?.length || book.accounts.length !== 3 ||
      book.accounts.some((a, i) => a.id !== ids[i] || a.capital !== amounts[i] || a.lastT !== last ||
        !Number.isFinite(a.cash) || a.cash < 0 || Object.entries(a.positions).some(([s, p]) =>
          !universe.includes(s) || ![p.qty, p.price, p.t].every(n => Number.isFinite(n) && n > 0)))) {
    throw Error('已有账本与策略或本金不符，停止写入')
  }
}

/** 将最新可用价格应用到账本，不改动仓位。回撤取历史收盘净值及当前估值。 */
export function valueBook(book, prices, at) {
  const accounts = book.accounts.map(a => ({ ...a, net: equity(a, prices) }))
  const net = accounts.reduce((v, a) => v + a.net, 0)
  const cash = accounts.reduce((v, a) => v + a.cash, 0)
  return {
    ...book, accounts, at, cash, ...metrics([...book.curve.map(x => x[1]), net]),
    // 必须在截断最近成交之前汇总，否则持有较久的仓位会丢掉成本。
    coins: attribution(book.trades,accounts,prices),
    trades: book.trades.slice(-100).reverse(), count: book.trades.length
  }
}

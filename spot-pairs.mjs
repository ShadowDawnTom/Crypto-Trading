import { day } from './spot-engine.mjs'

const capital = 1_000_000
const cost = 0.0015 // 单边手续费与不利滑点合计，开仓、换仓和期末结清分别计提。
const from = Date.UTC(2025, 0, 1)
const lastYear = Date.UTC(2025, 11, 26)
const to = Date.UTC(2026, 11, 26)
const basket = ['SOL', 'BNB', 'XRP', 'LINK', 'ADA']

/**
 * 用现货报价估算假想多空价差。首币是一腿，其余币等分另一腿，fixed 表示固定做多首币。
 * 借用成本按每日开盘调仓后的空头名义金额计提。只累计价差损益，卖空所得不进入可投资本金。
 */
function replay(days, symbols, begin, fixed, rate, ticks) {
  const qty = symbols.map(() => 0)
  const prices = symbols.map(() => 0)
  let net = capital, high = capital, dd = 0, peak = 0, principalPeak = 0
  let fees = 0, borrow = 0, orders = 0, limited = 0, exitLimited = false

  // 开盘跳空和收盘都要检查名义敞口，成交限制可能让旧仓不能立刻回到目标。
  function mark(values) {
    let gross = 0
    for (const [i, price] of values.entries()) {
      if (!(price > 0 && Number.isFinite(price))) throw Error('配对价格异常 ' + symbols[i])
      net += qty[i] * (price - prices[i])
      prices[i] = price
      gross += Math.abs(qty[i] * price)
    }
    if (!(net > 0 && Number.isFinite(net))) throw Error('配对净值异常')
    high = Math.max(high, net)
    dd = Math.min(dd, 100 * (net / high - 1))
    peak = Math.max(peak, 100 * gross / net)
    principalPeak = Math.max(principalPeak, 100 * gross / capital)
    return gross
  }

  for (let t = begin; t < to; t += day) {
    const prior = symbols.map(s => days.get(t - day)?.[s])
    const today = symbols.map(s => days.get(t)?.[s])
    if (prior.some(r => !Number.isFinite(r?.ret30) || !(r.v20 > 0 && Number.isFinite(r.v20))) ||
        today.some(r => !r || (ticks > 1 && r.marks?.length !== ticks))) {
      throw Error('配对历史不足 ' + symbols.join('/') + ' ' + t)
    }
    const other = prior.slice(1).reduce((sum, r) => sum + r.ret30, 0) / (symbols.length - 1)
    // 同样的收益率求篮子平均时会有尾差，不能因此开仓。
    const diff = prior[0].ret30 - other
    const side = fixed ? 1 : Math.abs(diff) < 1e-12 ? 0 : Math.sign(diff)
    const gross = mark(today.map(r => r.o))
    // 每腿上限为本金与净值较小者的 25%，先预留旧仓全平再重开的交易费和一日借用费。
    const leg = Math.max(0, Math.min(net, capital) - cost * gross) / (4 + 2 * cost + rate / 365)
    const delta = qty.map((q, i) => side * leg * (i ? -1 / (symbols.length - 1) : 1) - q * prices[i])
    const caps = prior.map(r => 0.01 * r.v20)
    // 以最难成交的一项为准同步缩放两腿，避免另一腿单独成交。次日按新信号重算。
    const scale = Math.min(1, ...delta.map((v, i) => v ? caps[i] / Math.abs(v) : 1))
    if (scale < 1) limited++
    let short = 0
    for (const [i, change] of delta.entries()) {
      const amount = change * scale
      if (Math.abs(amount) > 1e-8) {
        qty[i] += amount / prices[i]
        fees += cost * Math.abs(amount)
        net -= cost * Math.abs(amount)
        orders++
      }
      short += Math.max(0, -qty[i] * prices[i])
    }
    const daily = short * rate / 365
    borrow += daily
    net -= daily
    mark(prices)
    for (let k = 0; k < ticks; k++) {
      mark(today.map(r => ticks === 1 ? r.c : r.marks[k][0]))
    }
    if (t + day === to) {
      // 期末扣费估值，不虚构立即成交。当天剩余额度无法结清时单列标记。
      exitLimited = qty.some((q, i) => Math.abs(q * prices[i]) + Math.abs(delta[i] * scale) > caps[i] + 1e-8)
      const charge = qty.reduce((sum, q, i) => sum + cost * Math.abs(q * prices[i]), 0)
      net -= charge
      fees += charge
      if (!(net > 0)) throw Error('配对结清后净值异常')
      dd = Math.min(dd, 100 * (net / high - 1))
    }
  }
  const annual = 100 * ((net / capital) ** (365 * day / (to - begin)) - 1)
  return { ret: 100 * (net / capital - 1), annual, dd, orders, fees, borrow, peak, principalPeak,
    over: peak > 100 || principalPeak > 100, limited, exitLimited }
}

/**
 * 输入主样本与股票代币样本的 spotDays 结果，返回独立的配对假设，绝不写入现货账本。
 * 收益、回撤、名义敞口均为百分数，stress 是借用年费由 5% 上调到 15% 的年化收益。
 */
export function pairStudy(days, gate) {
  const rows = []
  function add(base, others, fixed = false) {
    const token = base === 'MSTRX'
    const history = token ? gate : days
    const begin = token ? lastYear : from
    const ticks = token ? 1 : 6
    const symbols = [base, ...others]
    const label = others.length === 1 ? others[0] : '五币篮子'
    const name = fixed ? '多 ' + base + ' 空 ' + label : base + ' / ' + label
    const rule = (fixed ? '每日固定多前者、空后者。' : '按昨日 30 日涨幅多强空弱，持平空仓。') +
      (others.length > 1 ? '篮子等权含 ' + others.join('、') + '。' : '')
    const normal = replay(history, symbols, begin, fixed, 0.05, ticks)
    const stress = replay(history, symbols, begin, fixed, 0.15, ticks)
    rows.push({ name, rule, from: begin, to, ...normal, stress: stress.annual,
      stressOver: stress.over, stressExitLimited: stress.exitLimited, interval: token ? '1D' : '4H' })
  }
  for (const s of ['ETH', 'SOL', 'BNB', 'XRP', 'LINK']) add('BTC', [s])
  add('BTC', basket)
  add('BTC', basket, true)
  add('ETH', basket)
  add('MSTRX', ['BTC'])
  add('MSTRX', ['BTC'], true)
  add('MSTRX', ['ETH'])
  // 只有调用方提供 GTC 报价才加入该组。若有部分数据但中途缺失，回放仍会报错。
  if ([...gate.values()].some(row => row.GTC)) {
    add('MSTRX', ['GTC'])
    add('MSTRX', ['GTC'], true)
  }
  return rows
}

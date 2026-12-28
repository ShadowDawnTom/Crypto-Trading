const hour = 3600000
const day = 24 * hour
const capital = 1_000_000
const valid = n => Number.isFinite(n) && n > 0

/** 核对本次固定月档，返回整点费率索引。不能把缺失的结算点当零费率。 */
function validate({ symbol, from, to, bars, marks, fees }) {
  if (symbol !== 'GTCUSDT' || from !== Date.UTC(2025, 11, 1) || to !== Date.UTC(2026, 11, 1) ||
      bars.length !== (to - from) / day + 20 || marks.length !== (to - from) / hour) throw Error('GTC 样本范围错误')
  for (const [i, [t, o, c, volume]] of bars.entries()) {
    if (t !== from + (i - 20) * day || ![o, c, volume].every(valid)) throw Error('GTC 日线异常')
  }
  for (const [i, [t, open, high, close]] of marks.entries()) {
    if (t !== from + i * hour || ![open, high, close].every(valid) ||
        high < Math.max(open, close)) throw Error('GTC 小时标记异常')
  }
  const rates = new Map()
  let previous = from - 8 * hour
  for (const [raw, n, rate] of fees) {
    const t = Math.round(raw / hour) * hour
    // 该年 10 月曾从八小时变成一小时，再改为四小时，不能按固定频率推算。
    if (Math.abs(raw - t) > 60000 || ![1, 4, 8].includes(n) || t !== previous + n * hour ||
        !Number.isFinite(rate) || Math.abs(rate) > 0.1) throw Error('GTC 资金费率异常')
    rates.set(t, rate)
    previous = t
  }
  if (previous !== to - 4 * hour) throw Error('GTC 资金费率尾段不完整')
  return rates
}

// 买入或回补按不利滑点加价，手续费按滑点后的交易金额计算。返回合计损耗。
function cost(amount, buy) {
  return Math.abs(amount) * (0.0005 + 0.001 * (buy ? 1.0005 : 0.9995))
}

/**
 * 独立配对压力测试，gate 是 spotDays 的日线索引，raw 为本地币安 GTCUSDT 历史快照。
 * leg 是单腿目标占本金和净值较低者的小数比例，上限 25%，超限直接拒绝。
 * 两地各放 50 万，不调拨，不把开空名义金额当现金。收益与敞口用百分数，费用用 USDT。
 * Gate 只有日线，组合回撤只看日末。短腿另查每小时最高标记价下的保证金余量。
 */
export function gtcStudy(gate, raw, leg = 0.25) {
  if (!valid(leg) || leg > 0.25) throw Error('单腿目标仓位须大于零且不超过 25%')
  const rates = validate(raw)
  const { from, to, bars, marks } = raw
  let cash = capital / 2, margin = capital / 2
  let long = 0, short = 0, basis = 0
  let orders = 0, limited = 0, fees = 0, funding = 0
  let net = capital, high = capital, dd = 0, peak = 0, breaches = 0
  let legExcess = 0, minMargin = margin, shortPeak = 0, exitLimited = false
  let hourlyBreaches = 0, grossUpper = 0
  for (let i = 20; i < bars.length; i++) {
    const [t, open, close] = bars[i]
    const spot = gate.get(t)?.MSTRX
    const v20 = gate.get(t - day)?.MSTRX?.v20
    if (spot?.t !== t || ![spot.o, spot.h, spot.c, v20].every(valid)) throw Error('MSTRX 现货日期或成交额缺失 ' + t)
    const offset = (i - 20) * 24
    // 先结算上个交易日留下的仓位，再按今日开盘调仓。正资金费率由多头支付给空头。
    margin += short * (basis - open)
    basis = open
    const overnight = short * marks[offset][1] * (rates.get(t) ?? 0)
    margin += overnight
    funding += overnight
    const a = long * spot.o
    const b = short * open
    const equity = cash + a + margin
    const capA = v20 * 0.01
    const capB = bars.slice(i - 20, i).reduce((sum, row) => sum + row[3], 0) / 20 * 0.01
    // 只按较慢的一腿同步扩仓。遇到跳空优先减掉较大一腿的偏差，减仓同样受各自的限额约束。
    const target = Math.min(capital, equity) * leg
    const paired = Math.min(target, a + capA, b + capB, (cash + a) / 1.002, margin / 1.002)
    const da = Math.max(-capA, paired - a)
    const db = Math.max(-capB, paired - b)
    if (paired < target || a + da > paired + 1e-6 || b + db > paired + 1e-6) limited++
    if (Math.abs(da) > 1e-8) orders++
    if (Math.abs(db) > 1e-8) orders++
    const ca = cost(da, da > 0)
    const cb = cost(db, db < 0)
    cash -= da + ca
    margin -= cb
    fees += ca + cb
    long = (a + da) / spot.o
    short = (b + db) / open
    if (cash < 0 || margin <= 0 || long < 0 || short < 0 ||
        a + da + b + db > Math.min(capital, equity - ca - cb)) throw Error('跨所配对缺少可用资金 ' + t)

    for (let j = 0; j < 24; j++) {
      const [ts, mark, top] = marks[offset + j]
      if (j > 0) {
        const payment = short * mark * (rates.get(ts) ?? 0)
        margin += payment
        funding += payment
      }
      const balance = margin + short * (open - top)
      // 没有维持保证金档位和强平明细，若已资不抵债则不能继续展示完整回测。
      if (!(balance > 0)) throw Error('GTC 空腿保证金耗尽 ' + ts)
      minMargin = Math.min(minMargin, balance)
      shortPeak = Math.max(shortPeak, 100 * short * top / balance)
      // 总名义和组合净值都含同一笔现货市值，比较时可约掉。两边最高价相加只给本金占比上界。
      if (short * top > cash + balance) hourlyBreaches++
      grossUpper = Math.max(grossUpper, 100 * (long * spot.h + short * top) / capital)
    }
    const longValue = long * spot.c
    const shortValue = short * marks[offset + 23][3]
    net = cash + longValue + margin + short * open - shortValue
    const gross = longValue + shortValue
    const riskBase = Math.min(capital, net)
    if (gross > riskBase) breaches++
    if (Math.max(longValue, shortValue) > leg * riskBase) legExcess++
    peak = Math.max(peak, 100 * gross / net)
    // 期末只做含费退出估值，用合约成交收盘价替代标记价，不虚构当日能全额卖出。
    if (t + day === to) {
      const exit = cost(longValue, false) + cost(short * close, true)
      fees += exit
      net += shortValue - short * close - exit
      exitLimited = longValue + Math.abs(da) > capA || short * close + Math.abs(db) > capB
    }
    if (!valid(net)) throw Error('配对净值异常 ' + t)
    high = Math.max(high, net)
    dd = Math.min(dd, 100 * (net / high - 1))
  }
  return {
    name: '多 MSTRx · 空 GTC',
    rule: `Gate 现货对币安 Gitcoin 永续。每日等额调仓，每腿目标最多 ${leg * 100}%，各按前 20 日日均成交额的 1% 分批。按日末估值，期末扣退出成本。`,
    from, to, net, ret: 100 * (net / capital - 1), annual: 100 * ((net / capital) ** (365 * day / (to - from)) - 1),
    dd, orders, peak, limited, fees, funding, withoutFunding: 100 * ((net - funding) / capital - 1),
    breaches, legExcess, minMargin, shortPeak, exitLimited, hourlyBreaches, grossUpper
  }
}

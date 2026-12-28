import { day } from './spot-engine.mjs'

const capital = 1_000_000

// 和回测引擎使用相同的 USDT 对账容差，拒绝缺失值和非有限值。
function check(value, expected, label) {
  if (!Number.isFinite(value) || !Number.isFinite(expected) || Math.abs(value - expected) > 1e-5) {
    throw Error('现货审计对账失败 ' + label)
  }
}

// 每个时点的币种贡献是累计现金流加持仓市值。两时点之差同时覆盖换仓和原有持仓。
function change(before, after, delta) {
  const result = {}
  let total = 0
  for (const [s, value] of after) {
    const amount = value - (before.get(s) ?? 0)
    if (amount !== 0) result[s] = amount
    total += amount
  }
  check(total, delta, '分币贡献合计')
  return result
}

/**
 * 按 runSpot 的完整成交明细复核 [from,to)，只从 cut 前一收盘起统计收益和回撤。
 * 时点均为 UTC 毫秒，cost 必须匹配原回测。收益和回撤用百分数，分币贡献用 USDT。
 * 切分只重设统计基准，保留此前现金和持仓，不重跑策略，也不改动原始账本。
 */
export function auditSpot(days, run, from, to, cut, cost = 1) {
  if (![from, to, cut].every(t => Number.isSafeInteger(t) && t % day === 0) ||
      cut < from || cut >= to || !(cost > 0 && cost <= 10)) throw Error('现货审计范围或成本异常')
  if (run.fills.length !== run.orders || run.curve.length !== (to - from) / day + 1) {
    throw Error('现货审计需要完整成交及全段曲线')
  }
  const fee = 0.001 * cost
  const slip = 0.0005 * cost
  const positions = new Map()
  const flows = new Map()
  let cash = capital, net = capital, cursor = 0
  let point = new Map(), base, initial, peak, peakPoint
  let peakTime = cut, peakAt = cut, troughAt = cut
  let dd = 0, lowDD = 0, loss = {}
  let flatDays = 0, exposure = 0
  const curve = [0], drawdown = [0]

  for (let t = from; t < to; t += day) {
    const today = days.get(t)
    if (!today) throw Error('缺少现货审计行情 ' + t)
    if (t === cut) {
      // 在当日成交之前保存前一收盘，切分当天的跳空和费用归入新统计期。
      initial = peak = net
      base = peakPoint = point
    }
    while (run.fills[cursor]?.t === t) {
      const { s, buy, qty, amount, price } = run.fills[cursor++]
      const open = today[s]?.o
      const side = buy ? 1 : -1
      check(price, open * (1 + side * slip), s + ' 成交价')
      check(amount, price * qty * (1 + side * fee), s + ' 成交金额')
      const held = (positions.get(s) ?? 0) + side * qty
      if (!(qty > 0 && amount > 0) || held < 0) throw Error('现货成交数量异常 ' + s)
      // 引擎清仓时按同一开盘价抹去浮点尾差，避免虚构残余仓位。
      if (!buy && held * open < 1e-7) positions.delete(s)
      else positions.set(s, held)
      cash -= side * amount
      flows.set(s, (flows.get(s) ?? 0) - side * amount)
    }

    // 即使开盘全部卖出，也在首根收盘记录现金净值，不能把清仓造成的谷底推迟到日末。
    const first = positions.keys().next().value ?? Object.keys(today)[0]
    const ticks = today[first]?.marks?.length ?? 1
    let worst = 0
    // 收盘先按原价估值；期末再按含费卖价记一笔同时间的净值，不能漏掉最后的退出成本。
    const last = t + day === to
    for (let k = 0; k < ticks + Number(last); k++) {
      const settle = k === ticks
      const at = settle ? to : t + (k + 1) * day / ticks
      point = new Map(flows)
      let value = 0, low = cash
      for (const [s, qty] of positions) {
        const row = today[s]
        if (!row || (row.marks?.length ?? 1) !== ticks) throw Error('现货估值周期错位 ' + s)
        const [close, floor] = settle ? [row.c * (1 - slip) * (1 - fee), row.l]
          : row.marks?.[k] ?? [row.c, row.l]
        if (!(close > 0 && floor > 0)) throw Error('现货估值价格异常 ' + s)
        value += qty * close
        low += qty * floor
        point.set(s, point.get(s) + qty * close)
      }
      net = cash + value
      if (t < cut) continue
      // 只取每天最后一根的实际持仓，排除期末假设卖出。
      if (k === ticks - 1) {
        if (!positions.size) flatDays++
        exposure += 100 * value / net
      }
      // 根内最低价压力情景只能与此前峰值比较，峰谷归因只按收盘和期末净值计算。
      if (!settle) lowDD = Math.min(lowDD, 100 * (low / peak - 1))
      if (net > peak) {
        peak = net
        peakTime = at
        peakPoint = point
      }
      const dip = 100 * (net / peak - 1)
      worst = Math.min(worst, dip)
      if (dip < dd) {
        dd = dip
        peakAt = peakTime
        troughAt = at
        loss = change(peakPoint, point, net - peak)
      }
    }
    check(net, capital * (1 + run.curve[(t - from) / day + 1] / 100), '日末净值 ' + t)
    if (t >= cut) {
      curve.push(100 * (net / initial - 1))
      drawdown.push(worst)
    }
  }
  if (cursor !== run.fills.length) throw Error('现货成交日期错位')
  check(net, run.net, '全段净值')
  for (const s of new Set([...point.keys(), ...Object.keys(run.pnl)])) check(point.get(s), run.pnl[s], s)
  const pnl = change(base, point, net - initial)
  return { initial, net, ret: curve.at(-1), dd, lowDD: Math.min(lowDD, dd), peakAt, troughAt, loss, pnl, curve, drawdown,
    flatDays, exposure: exposure / (curve.length - 1) }
}

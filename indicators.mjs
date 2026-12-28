// 不补零也不跳过坏点，否则会改变均线周期或打乱两个币的时间对应关系。
function validPrices(prices) {
  if (!Array.isArray(prices)) return false
  for (const value of prices) {
    if (!Number.isFinite(value) || value <= 0) return false
  }
  return true
}

// 忽略递推累积的浮点尾差，避免横盘被识别成趋势。
function above(a, b) {
  return a - b > Math.max(Math.abs(a), Math.abs(b)) * 1e-12
}

/**
 * 用同一批收盘价计算一个周期的 MA 和 EMA，返回与原序列等长的两条线。
 * MA 在窗口未满时留空，EMA 以首个收盘价起算，历史越短初值影响越大。
 */
function averages(closes, period) {
  const ma = []
  const ema = []
  const weight = 2 / (period + 1)
  let mean = 0
  let weighted = closes[0]
  for (let i = 0; i < closes.length; i++) {
    const price = closes[i]
    mean += i < period ? (price - mean) / (i + 1) : (price - closes[i - period]) / period
    weighted += weight * (price - weighted)
    ma.push(i + 1 < period ? null : mean)
    ema.push(weighted)
  }
  return [{ name: 'MA' + period, values: ma }, { name: 'EMA' + period, values: ema }]
}

/**
 * 根据连续已收盘价格和三个递增周期，返回六条均线及最新形态。
 * dense、wide 为线间极差占收盘价的百分数。需要额外一根历史判断是否扩大。
 * 数据不足、价格异常或参数不合法时返回 null。
 */
export function moving(closes, periods = [20, 60, 120], dense = 1, wide = 3) {
  if (!Array.isArray(periods) || periods.length !== 3) return null
  for (let i = 0; i < periods.length; i++) {
    if (!Number.isInteger(periods[i]) || periods[i] <= (periods[i - 1] ?? 0)) return null
  }
  if (!Number.isFinite(dense) || !Number.isFinite(wide) || dense < 0 || wide <= dense) return null
  if (!validPrices(closes) || closes.length <= periods[2]) return null

  const lines = periods.flatMap(period => averages(closes, period))
  const close = closes.at(-1)
  const latest = lines.map(line => line.values.at(-1))
  const prior = lines.map(line => line.values.at(-2))
  const high = Math.max(...latest)
  const low = Math.min(...latest)
  const spread = (high - low) / close * 100
  const previous = (Math.max(...prior) - Math.min(...prior)) / closes.at(-2) * 100
  // 宽度虽大但已收窄时，不能继续标记发散。
  const phase = spread <= dense ? '密集' : spread >= wide && above(spread, previous) ? '发散' : '过渡'
  const position = above(close, high) ? '上方' : above(low, close) ? '下方' : '线间'
  const slope = above(latest[0], prior[0]) ? '向上' : above(prior[0], latest[0]) ? '向下' : '走平'

  // MA 和 EMA 各自比较短、中、长三条线，只有两组排列一致才算同向。
  const [short, eShort, mid, eMid, long, eLong] = latest
  const bull = above(short, mid) && above(mid, long) && above(eShort, eMid) && above(eMid, eLong)
  const bear = above(mid, short) && above(long, mid) && above(eMid, eShort) && above(eLong, eMid)
  const trend = bull ? '多头' : bear ? '空头' : '交织'
  return { lines, spread, previous, phase, position, trend, slope, close }
}

/**
 * 比较同一时间轴上的币价和基准价，返回累计涨跌幅、超额、最大回撤和抗跌表现。
 * 超额和抗跌表现单位为百分点，回撤为非正百分数。样本无效返回 null。
 * 调用方须按时间对齐两组价格，至少包含起点和终点。
 */
export function compare(prices, benchmark) {
  if (!validPrices(prices) || !validPrices(benchmark) ||
      prices.length < 2 || prices.length !== benchmark.length) return null

  const series = prices.map(price => (price - prices[0]) / prices[0] * 100)
  const change = series.at(-1)
  const excess = change - (benchmark.at(-1) - benchmark[0]) / benchmark[0] * 100
  let peak = prices[0]
  let drawdown = 0
  let downCount = 0
  let assetFactor = 1
  let benchmarkFactor = 1
  for (let i = 1; i < prices.length; i++) {
    peak = Math.max(peak, prices[i])
    drawdown = Math.min(drawdown, (prices[i] - peak) / peak * 100)
    // 只复合基准下跌时段的收益，避免基准反弹时的涨幅掩盖实际跌幅。
    if (benchmark[i] < benchmark[i - 1]) {
      assetFactor *= prices[i] / prices[i - 1]
      benchmarkFactor *= benchmark[i] / benchmark[i - 1]
      downCount++
    }
  }
  // 没有下跌样本时无从比较，不给一个看似中性的零分。
  const defense = downCount ? (assetFactor - benchmarkFactor) * 100 : null
  return { series, change, excess, drawdown, defense, downCount }
}

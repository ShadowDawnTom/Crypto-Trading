const day = 86400000
const maPeriods = [10, 20, 50, 100, 150, 200]
const emaPeriods = [10, 20, 50, 100, 200]
const horizons = [3, 7, 14, 21, 30, 60, 90, 120, 180]

// 与技术指标页保持一致，先求均值再求总体方差，低价横盘也能得到零波动。
function mean(values) {
  return values.reduce((avg, v, i) => avg + (v - avg) / (i + 1), 0)
}

function deviation(values, center = mean(values)) {
  return Math.sqrt(values.reduce((sum, v) => sum + (v - center) ** 2, 0) / values.length)
}

/**
 * 给当前行补 Wilder 指标。state 只在本币本次计算中递推，首日无前收盘。
 * 第 14 个变动才有 DI 和 DX，此后还要积累 14 个 DX 才有 ADX。
 */
function wilder(row, prev, state, i) {
  row.rsi2 = row.rsi14 = row.atr14 = row.plusDI = row.minusDI = row.adx14 = null
  if (!prev) return
  const delta = row.c - prev.c
  for (const period of [2, 14]) {
    const n = Math.min(i, period)
    const r = state[period]
    r.up += (Math.max(0, delta) - r.up) / n
    r.down += (Math.max(0, -delta) - r.down) / n
    if (i >= period) row['rsi' + period] = r.up + r.down ? 100 * r.up / (r.up + r.down) : 50
  }

  const n = Math.min(i, 14)
  const tr = Math.max(row.h, prev.c) - Math.min(row.l, prev.c)
  const up = row.h - prev.h
  const down = prev.l - row.l
  state.atr += (tr - state.atr) / n
  // 同时创出新高和新低时，只计扩张较大的一侧。
  state.plus += ((up > down && up > 0 ? up : 0) - state.plus) / n
  state.minus += ((down > up && down > 0 ? down : 0) - state.minus) / n
  if (i < 14) return
  const { atr, plus, minus } = state
  row.atr14 = atr
  row.plusDI = atr ? 100 * plus / atr : 0
  row.minusDI = atr ? 100 * minus / atr : 0
  const dx = plus + minus ? 100 * Math.abs(plus - minus) / (plus + minus) : 0
  state.adx += (dx - state.adx) / Math.min(i - 13, 14)
  if (i >= 27) row.adx14 = state.adx
}

/**
 * 用截至当日的行计算通道。随机指标和回撤包含今日，突破基准只取昨日及以前。
 * 倒推最多 100 天，在对应窗口的末端记录极值，避免重复遍历全历史。
 */
function channels(row, rows, i) {
  row.high20 = row.high55 = row.high100 = row.low10 = row.low20 = row.low50 = row.low100 = null
  row.k14 = row.dd60 = null
  let high = -Infinity
  let low = Infinity
  let peak = row.c
  for (let n = 1; n <= Math.min(i, 100); n++) {
    const prior = rows[i - n]
    high = Math.max(high, prior.h)
    low = Math.min(low, prior.l)
    peak = Math.max(peak, prior.c)
    if (n === 13) {
      const top = Math.max(high, row.h)
      const bottom = Math.min(low, row.l)
      row.k14 = top > bottom ? (row.c - bottom) / (top - bottom) * 100 : 50
    }
    if (n === 59) row.dd60 = row.c / peak - 1
    if (n === 20 || n === 55 || n === 100) row['high' + n] = high
    if (n === 10 || n === 20 || n === 50 || n === 100) row['low' + n] = low
  }
}

/** 用含当日的 20 根日线计算布林带、价量和 CCI，带宽为比例，成交额单位与输入相同。 */
function bands(row, rows) {
  row.bbUpper = row.bbLower = row.width = row.cci20 = row.obv20 = row.v20 = row.cmf20 = null
  if (rows.length < 20) return
  const recent = rows.slice(-20)
  const half = 2 * deviation(recent.map(r => r.c), row.ma20)
  row.bbUpper = row.ma20 + half
  row.bbLower = row.ma20 - half
  row.width = 2 * half / row.ma20
  const typical = recent.map(r => (r.h + r.l + r.c) / 3)
  const center = mean(typical)
  const mad = mean(typical.map(v => Math.abs(v - center)))
  row.cci20 = mad ? (typical.at(-1) - center) / (0.015 * mad) : 0
  row.obv20 = mean(recent.map(r => r.obv))
  row.v20 = mean(recent.map(r => r.volume))
  // 无振幅的当日没有方向，20 日都没成交时无法计算资金流占比。
  const flow = recent.reduce((sum, { h, l, c, volume }) =>
    h === l ? sum : sum + volume * ((c - l) - (h - c)) / (h - l), 0)
  if (row.v20 > 0) row.cmf20 = flow / (20 * row.v20)
}

/** 收益和波动用小数表示。N 个日收益需 N+1 个收盘价，币市按 365 天年化。 */
function risk(row, closes, returns, i) {
  for (const n of horizons) row['ret' + n] = i >= n ? row.c / closes[i - n] - 1 : null
  row.vol20 = row.vol60 = row.down60 = row.eff20 = null
  if (i < 20) return
  row.vol20 = deviation(returns.slice(-20)) * Math.sqrt(365)
  let path = 0
  for (let j = i - 19; j <= i; j++) path += Math.abs(closes[j] - closes[j - 1])
  row.eff20 = path ? (row.c - closes[i - 20]) / path : 0
  if (i < 60) return
  const recent = returns.slice(-60)
  row.vol60 = deviation(recent) * Math.sqrt(365)
  // 下行波动以所有观察日作分母，非负收益的贡献为零。
  row.down60 = Math.sqrt(recent.reduce((sum, r) => sum + Math.min(0, r) ** 2, 0) / 60 * 365)
}

/**
 * 输入单币连续、已收盘的 UTC 日线 [时间毫秒, 开, 高, 低, 收, 成交额]。
 * 返回等长日特征，每行只用截至当日的行情。预热不足的字段留空，缺日或坏价直接报错。
 */
export function features(bars) {
  if (!Array.isArray(bars)) throw new TypeError('日线必须为数组')
  const rows = []
  const closes = []
  const returns = []
  const ema = {}
  const state = { 2: { up: 0, down: 0 }, 14: { up: 0, down: 0 }, atr: 0, plus: 0, minus: 0, adx: 0 }
  let signal = 0
  for (const [i, bar] of bars.entries()) {
    if (!Array.isArray(bar) || bar.length !== 6) throw new RangeError('日线格式错误，下标 ' + i)
    const [t, o, h, l, c, volume] = bar
    const prev = rows.at(-1)
    if (!Number.isSafeInteger(t) || t % day || (prev && t !== prev.t + day)) {
      throw new RangeError('UTC 日线不连续，下标 ' + i)
    }
    if (![o, h, l, c].every(v => Number.isFinite(v) && v > 0) || h < Math.max(o, c) ||
        l > Math.min(o, c) || !Number.isFinite(volume) || volume < 0) {
      throw new RangeError('日线价格或成交额异常，下标 ' + i)
    }

    const row = { t, o, h, l, c, volume }
    rows.push(row)
    closes.push(c)
    if (prev) returns.push(c / prev.c - 1)
    // OBV 首日从零累计，收盘相等时不计入当日成交额。
    row.obv = prev ? prev.obv + Math.sign(c - prev.c) * volume : 0
    for (const n of maPeriods) row['ma' + n] = i + 1 >= n ? mean(closes.slice(-n)) : null
    // 与指标页一样从首价递推，输出时单独控制预热，信号线要等满 9 个有效 DIF。
    for (const n of [...emaPeriods, 12, 26]) {
      ema[n] = i ? ema[n] + 2 / (n + 1) * (c - ema[n]) : c
    }
    for (const n of emaPeriods) row['ema' + n] = i + 1 >= n ? ema[n] : null
    const dif = ema[12] - ema[26]
    signal += 2 / 10 * (dif - signal)
    row.macd = i >= 25 ? dif : null
    row.signal = i >= 33 ? signal : null
    wilder(row, prev, state, i)
    channels(row, rows, i)
    bands(row, rows)
    risk(row, closes, returns, i)
    // 禁止将溢出的指标序列化为 null，以免被误认成预热期。
    if (Object.values(row).some(v => v !== null && !Number.isFinite(v))) {
      throw new RangeError('日线指标超出数值范围，下标 ' + i)
    }
  }
  return rows
}

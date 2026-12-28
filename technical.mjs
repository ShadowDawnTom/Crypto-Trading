// 递推均值能让小数价格横盘时的方差和平均偏差保持为零。
function mean(values) {
  return values.reduce((avg, value, i) => avg + (value - avg) / (i + 1), 0)
}

// 与均线页一样用首个收盘价起算。这里只取末值，不需要多一根来比较斜率。
function ema(closes, period) {
  const weight = 2 / (period + 1)
  return closes.reduce((avg, value) => avg + weight * (value - avg))
}

/** 用每根收盘价递推快慢线和信号线，返回最新 MACD，柱值采用两倍差。 */
function macd(closes) {
  let fast = closes[0]
  let slow = closes[0]
  let dea = 0
  for (const close of closes) {
    fast += 2 / 13 * (close - fast)
    slow += 2 / 27 * (close - slow)
    dea += 2 / 10 * (fast - slow - dea)
  }
  const dif = fast - slow
  return { dif, dea, hist: 2 * (dif - dea) }
}

/**
 * 从第二根开始，用前收盘计算真实波幅和涨跌。前 14 个变化量取均值，此后按 Wilder 递推。
 * ADX 等第一笔有效 DX 出现后再单独预热 14 根。无涨跌时 RSI 取中性，方向强度取零。
 */
function wilder(bars) {
  let gain = 0
  let loss = 0
  let atr = 0
  let plus = 0
  let minus = 0
  let adx = 0
  for (let i = 1; i < bars.length; i++) {
    const [, high, low, close] = bars[i]
    const [, prevHigh, prevLow, prevClose] = bars[i - 1]
    const n = Math.min(i, 14)
    gain += (Math.max(close - prevClose, 0) - gain) / n
    loss += (Math.max(prevClose - close, 0) - loss) / n
    const tr = Math.max(high, prevClose) - Math.min(low, prevClose)
    atr += (tr - atr) / n
    // 同一根只计更强的一边，两侧扩张相等时都不计入方向运动。
    const up = high - prevHigh
    const down = prevLow - low
    plus += ((up > down && up > 0 ? up : 0) - plus) / n
    minus += ((down > up && down > 0 ? down : 0) - minus) / n
    if (i >= 14) {
      // DX 分子、分母中的 ATR 可以约掉，完全横盘时不做除法。
      const dx = plus + minus ? Math.abs(plus - minus) / (plus + minus) * 100 : 0
      adx += (dx - adx) / Math.min(i - 13, 14)
    }
  }
  return {
    rsi: gain + loss ? gain / (gain + loss) * 100 : 50,
    atr, atrPct: atr / bars.at(-1)[3] * 100,
    plusDI: atr ? plus / atr * 100 : 0,
    minusDI: atr ? minus / atr * 100 : 0,
    adx
  }
}

// 返回窗口内收盘价从最低到最高的位置。无振幅时用中点，避免虚假的极值。
function position(bars, i, period) {
  let high = bars[i][1]
  let low = bars[i][2]
  for (let n = i - period + 1; n < i; n++) {
    high = Math.max(high, bars[n][1])
    low = Math.min(low, bars[n][2])
  }
  return high > low ? (bars[i][3] - low) / (high - low) * 100 : 50
}

/** K、D 从 50 开始，满 9 根后按 1/3 权重依次平滑。J 可以越界，威廉指标使用负值。 */
function oscillators(bars) {
  let k = 50
  let d = 50
  for (let i = 8; i < bars.length; i++) {
    k += (position(bars, i, 9) - k) / 3
    d += (k - d) / 3
  }
  return { k, d, j: 3 * k - 2 * d, wr: position(bars, bars.length - 1, 14) - 100 }
}

/**
 * 输入连续、已收盘的 [开, 高, 低, 收] 和可选的同期 USDT 成交额，返回末根指标原值。
 * 少于 120 根或数据异常时整组返回 null。无成交额或前 20 根均额为零时仅量比为空。
 */
export function technical(bars, volume = []) {
  if (!Array.isArray(bars) || bars.length < 120 || !Array.isArray(volume) ||
      (volume.length && volume.length !== bars.length)) return null
  for (const v of volume) {
    if (!Number.isFinite(v) || v < 0) return null
  }
  const closes = []
  for (const bar of bars) {
    if (!Array.isArray(bar) || bar.length !== 4) return null
    const [o, h, l, c] = bar
    if (![o, h, l, c].every(v => Number.isFinite(v) && v > 0) ||
        h < Math.max(o, c) || l > Math.min(o, c)) return null
    closes.push(c)
  }
  const close = closes.at(-1)
  const recent = closes.slice(-20)
  const middle = mean(recent)
  // 布林带用收盘价的总体标准差。CCI 用典型价格的平均绝对偏差，二者不能混用。
  const width = 2 * Math.hypot(...recent.map(v => v - middle)) / Math.sqrt(20)
  const upper = middle + width
  const lower = middle - width
  const typical = bars.slice(-20).map(([, h, l, c]) => (h + l + c) / 3)
  const center = mean(typical)
  const deviation = mean(typical.map(v => Math.abs(v - center)))
  const previousVolume = mean(volume.slice(-21, -1))
  const result = {
    close, ...wilder(bars), ...macd(closes), ...oscillators(bars),
    upper, middle, lower, percentB: upper > lower ? (close - lower) / (upper - lower) * 100 : 50,
    cci: deviation === 0 ? 0 : (typical.at(-1) - center) / (0.015 * deviation),
    roc: (close / closes.at(-13) - 1) * 100,
    volumeRatio: previousVolume > 0 ? volume.at(-1) / previousVolume : null,
    ma20: middle, ema20: ema(closes, 20),
    ma60: mean(closes.slice(-60)), ema60: ema(closes, 60),
    ma120: mean(closes.slice(-120)), ema120: ema(closes, 120)
  }
  // 极端数值运算溢出时不把无穷大或 NaN 传给筛选和排序。
  return Object.values(result).every(v => v === null || Number.isFinite(v)) ? result : null
}

import test from 'node:test'
import assert from 'node:assert/strict'
import { features } from './spot-features.mjs'
import { technical } from './technical.mjs'

const day = 86400000
const flat = (n, p = 100) => Array.from({ length: n }, (_, i) => [i * day, p, p, p, p, 10])
const near = (a, b) => assert.ok(Number.isFinite(a) && Math.abs(a - b) < 1e-10, `${a} ≠ ${b}`)

test('首个有效值对应完整窗口，N 日涨跌和历史通道比 N 日均线多等一根', () => {
  const rows = features(flat(200, 0.00031))
  const first = {
    rsi2: 2, rsi14: 14, atr14: 14, plusDI: 14, minusDI: 14, adx14: 27,
    k14: 13, macd: 25, signal: 33, bbUpper: 19, bbLower: 19, width: 19,
    obv20: 19, v20: 19, cci20: 19, cmf20: 19, vol20: 20, vol60: 60, down60: 60, dd60: 59, eff20: 20
  }
  for (const n of [10, 20, 50, 100, 150, 200]) first['ma' + n] = n - 1
  for (const n of [10, 20, 50, 100, 200]) first['ema' + n] = n - 1
  for (const n of [3, 7, 14, 21, 30, 60, 90, 120, 180]) first['ret' + n] = n
  for (const n of [20, 55, 100]) first['high' + n] = n
  for (const n of [10, 20, 50, 100]) first['low' + n] = n
  for (const [key, index] of Object.entries(first)) {
    assert.equal(rows[index - 1][key], null, key)
    assert.ok(Number.isFinite(rows[index][key]), key)
  }
  const last = rows.at(-1)
  for (const key of ['rsi2', 'rsi14', 'k14']) assert.equal(last[key], 50)
  for (const key of ['width', 'cci20', 'cmf20', 'obv', 'eff20', 'vol20', 'down60']) assert.equal(last[key], 0)
})

test('截断未来行情不改变先前任何一行，重叠指标与现有技术页一致', () => {
  const bars = Object.freeze(flat(270).map(([t], i) => {
    const c = 100 + Math.sin(i / 6) * 5
    return Object.freeze([t, c, c + 2, c - 1, c, i * 100])
  }))
  const rows = features(bars)
  assert.equal(rows.length, bars.length)
  assert.deepEqual(rows.slice(0, 206), features(bars.slice(0, 206)))
  const row = rows.at(-1)
  const ref = technical(bars.map(b => b.slice(1, 5)))
  for (const [key, source] of Object.entries({
    ma20: 'ma20', ema20: 'ema20', macd: 'dif', signal: 'dea', rsi14: 'rsi', atr14: 'atr',
    plusDI: 'plusDI', minusDI: 'minusDI', adx14: 'adx', bbUpper: 'upper', bbLower: 'lower', cci20: 'cci'
  })) near(row[key], ref[source])
  near(row.k14, ref.wr + 100)
  near(row.width, (ref.upper - ref.lower) / ref.middle)
})

test('突破基准排除当日，随机 K 和收盘高点回撤包含当日', () => {
  const bars = flat(101)
  for (const [i, high, low] of [[0, 200, 10], [45, 180, 20], [50, 170, 40], [80, 160, 60], [90, 120, 80]]) {
    bars[i] = [i * day, 100, high, low, 100, 10]
  }
  bars[100] = [100 * day, 100, 500, 1, 110, 10]
  const row = features(bars).at(-1)
  assert.deepEqual([row.high20, row.high55, row.high100], [160, 180, 200])
  assert.deepEqual([row.low10, row.low20, row.low50, row.low100], [80, 60, 40, 10])
  near(row.k14, 109 / 499 * 100)
  near(row.dd60, 0)
})

test('OBV、CMF 和成交均额按传入金额计算，零成交时 CMF 留空', () => {
  const bars = flat(20)
  bars[18] = [18 * day, 100, 110, 100, 110, 30]
  bars[19] = [19 * day, 110, 110, 100, 100, 10]
  const row = features(bars).at(-1)
  near(row.obv, 20)
  near(row.obv20, 2.5)
  near(row.v20, 11)
  near(row.cmf20, 20 / 220)
  for (const b of bars) b[5] = 0
  assert.equal(features(bars).at(-1).cmf20, null)
})

test('日收益先涨 10% 再跌 20%，波动用总体标准差，下行仅计负收益，效率带方向', () => {
  const bars = flat(61)
  bars[59] = [59 * day, 100, 110, 100, 110, 10]
  bars[60] = [60 * day, 110, 110, 88, 88, 10]
  const row = features(bars).at(-1)
  for (const n of [20, 60]) near(row['vol' + n], Math.sqrt((0.05 / n - (0.1 / n) ** 2) * 365))
  near(row.ret60, -0.12)
  near(row.down60, Math.sqrt(0.04 / 60 * 365))
  near(row.dd60, -0.2)
  near(row.eff20, -12 / 32)
  near(row.rsi2, 5 / 27 * 100)
})

test('空序列正常返回，异常价格、负成交额、错位或缺日均报错', () => {
  assert.deepEqual(features([]), [])
  for (const row of [[1, 1, 1, 1, 1, 0], [day, 1, 1, 1, 2, 0], [day, 1, 1, 1, 1, -1], flat(3)[2]]) {
    assert.throws(() => features([...flat(1), row]), RangeError)
  }
})

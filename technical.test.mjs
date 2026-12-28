import test from 'node:test'
import assert from 'node:assert/strict'
import { moving } from './indicators.mjs'
import { technical } from './technical.mjs'

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} ≠ ${expected}`)
}

const flat = (v = 100) => Array.from({ length: 120 }, () => [v, v, v, v])

test('刚满 120 根，低价横盘取中性，缺成交额只影响量比', () => {
  const p = 0.00031
  assert.deepEqual(technical(flat(p)), {
    close: p, rsi: 50, atr: 0, atrPct: 0, adx: 0, plusDI: 0, minusDI: 0,
    k: 50, d: 50, j: 50, wr: -50, upper: p, middle: p, lower: p, percentB: 50,
    dif: 0, dea: 0, hist: 0, cci: 0, roc: 0, volumeRatio: null,
    ma20: p, ema20: p, ma60: p, ema60: p, ma120: p, ema120: p
  })
})

test('最后一根跳空上涨，真实波幅含缺口，布林位置可超过 100%', () => {
  const bars = flat()
  bars[119] = [120, 120, 120, 120]
  const t = technical(bars)
  near(t.atr, 20 / 14)
  near(t.atrPct, 20 / 14 / 120 * 100)
  near(t.adx, 100 / 14)
  near(t.plusDI, 100)
  near(t.minusDI, 0)
  near(t.rsi, 100)
  near(t.roc, 20)
  near(t.middle, 101)
  near(t.upper, 101 + 2 * Math.sqrt(19))
  near(t.lower, 101 - 2 * Math.sqrt(19))
  near(t.percentB, 50 + 25 * Math.sqrt(19))
  near(t.cci, 10 / 0.015)
  near(t.k, 50 + 50 / 3)
  near(t.d, 50 + 50 / 9)
  near(t.j, 50 + 50 - 100 / 9)
  const dif = 20 * (2 / 13 - 2 / 27)
  near(t.dif, dif)
  near(t.dea, dif / 5)
  near(t.hist, dif * 1.6)
})

test('单边下行的 ADX 仍为正，威廉指标按 14 根最高最低价计算', () => {
  const bars = flat().map((_, i) => [220 - i, 221 - i, 219 - i, 220 - i])
  const t = technical(bars)
  near(t.rsi, 0)
  near(t.atr, 2)
  near(t.adx, 100)
  near(t.plusDI, 0)
  near(t.minusDI, 50)
  near(t.wr, -14 / 15 * 100)
  near(t.roc, -12 / 113 * 100)
  near(t.cci, -9.5 / (0.015 * 5))
})

test('方向运动扩张相等时不偏向一侧，RSI 使用前期递推涨跌', () => {
  const bars = flat()
  bars[118] = [100, 110, 90, 110]
  bars[119] = [110, 120, 80, 100]
  const t = technical(bars)
  near(t.adx, 0)
  near(t.plusDI, 0)
  near(t.minusDI, 0)
  near(t.rsi, 13 / 27 * 100)
  near(t.atr, (20 * 13 / 14 + 40) / 14)
})

test('同一组波动行情与均线页六线末值一致，不改写输入', () => {
  const closes = Array.from({ length: 540 }, (_, i) => 100 + Math.sin(i) * i / 20)
  const bars = Object.freeze(closes.map(c => Object.freeze([c, c, c, c])))
  const t = technical(bars)
  for (const { name, values } of moving(closes).lines) near(t[name.toLowerCase()], values.at(-1))
})

test('量比只看此前 20 根，分母为零和本根零成交含义不同', () => {
  const volumes = [...Array(99).fill(1000), ...Array(20).fill(10), 35]
  near(technical(flat(), volumes).volumeRatio, 3.5)
  volumes[119] = 0
  assert.equal(technical(flat(), volumes).volumeRatio, 0)
  assert.equal(technical(flat(), Array(120).fill(0)).volumeRatio, null)
})

test('样本不足、稀疏、错位、高低价异常或运算溢出时不发布结果', () => {
  for (const invalid of [null, Array(120), flat().slice(1), flat(Number.MAX_VALUE)]) {
    assert.equal(technical(invalid), null)
  }
  for (const row of [null, [1, 2, 1], [1, 2, 1, 3], [1, 3, 2, 3], [1, 1, 0, 1], [1, 1, 1, NaN], Array(4)]) {
    assert.equal(technical([row, ...flat()]), null)
  }
  for (const v of [[1], Array(120), Array(120).fill(-1), Array(120).fill(Infinity)]) {
    assert.equal(technical(flat(), v), null)
  }
})

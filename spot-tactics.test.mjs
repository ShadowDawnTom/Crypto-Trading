import test from 'node:test'
import assert from 'node:assert/strict'
import { features } from './spot-features.mjs'
import { tactics } from './spot-tactics.mjs'

const byId = Object.fromEntries(tactics.map(t => [t.id, t]))
const day = 86400000

test('三组各七种，105 根横盘日线预热后只读已就绪字段，不会无故开仓', () => {
  assert.equal(Object.keys(byId).length, 21)
  for (const group of ['趋势跟随', '均值回归', '量价突破']) {
    assert.equal(tactics.filter(t => t.group === group).length, 7)
  }
  const bars = Array.from({ length: 105 }, (_, i) => [i * day, 100, 100, 100, 100, 0])
  // 尚未预热和拼错的字段一经访问就失败，避免 null 在数值比较中变成零。
  const [y, x] = features(bars).slice(-2).map(row => new Proxy(Object.freeze(row), {
    get(target, key) {
      assert.ok(target[key] != null || key === 'cmf20', String(key))
      return target[key]
    }
  }))
  for (const t of tactics) {
    assert.match(t.id, /^[a-z]+$/)
    assert.ok(t.name && t.rule)
    assert.equal(t.enter(x, y), false, t.id)
    assert.equal(typeof t.exit(x, y, 1), 'boolean', t.id)
  }
  assert.equal(byId.flowtrend.exit(x, y, 1), false)
})

test('逐项检查入场、继续持有、离场，触发入场时不应同时满足退出条件', () => {
  // 每组依次为今日特征、昨日特征和下一日触发退出所需的变化。
  const cases = {
    smaride: [{ ma20: 101, ma100: 100 }, {}, { ma20: 100 }],
    emadip: [{ c: 103, l: 102, ema20: 102, ema50: 100 }, { c: 102, ema20: 101 }, { c: 99 }],
    macdlift: [{ macd: 1, signal: 0 }, { macd: 0, signal: 0 }, { macd: 0 }],
    dmitrend: [{ adx14: 25, plusDI: 30, minusDI: 15 }, {}, { plusDI: 15 }],
    cleanmove: [{ eff20: 0.35, c: 102, ma50: 100 }, {}, { eff20: 0 }],
    tworise: [{ ret30: 0.15, ret90: 0.01 }, {}, { ret90: 0 }],
    dontrail: [{ c: 104, high55: 103, low20: 90 }, {}, { c: 89 }],
    rsifast: [{ rsi2: 9, c: 104, ma100: 100 }, {}, { rsi2: 70 }],
    bandback: [{ c: 98, bbLower: 97, ma20: 100 }, { c: 96, bbLower: 97 }, { c: 100 }],
    rsiturn: [{ rsi14: 31 }, { rsi14: 30 }, { rsi14: 55 }],
    cciturn: [{ cci20: -90 }, { cci20: -100 }, { cci20: 0 }],
    beartrap: [{ o: 94, l: 90, c: 97, low20: 95, ma20: 100 }, {}, { c: 100 }],
    snapback: [{ c: 92, low10: 89 }, { ret3: 90 / 100 - 1, h: 91 }, { c: 88 }],
    engulf: [{ o: 90, c: 94, k14: 42 }, { o: 94, c: 90, ret7: -0.1 }, { k14: 80 }],
    cashbreak: [{ c: 101, high20: 100, low10: 90, volume: 151 }, { v20: 100 }, { c: 89 }],
    obvpush: [{ obv: -1, obv20: -2, c: 102, ma50: 99 }, { obv: -2, obv20: -2 }, { obv: -2 }],
    flowtrend: [{ cmf20: 0.12, c: 104, ma20: 100 }, {}, { cmf20: 0 }],
    squeeze: [{ c: 104, width: 0.15, bbUpper: 103, ma20: 96 }, { width: 0.12 }, { c: 95 }],
    atrjump: [{ c: 104, ema10: 102 }, { c: 100, atr14: 2 }, { c: 101 }],
    outside: [{ o: 99, l: 90, c: 102, volume: 120, low10: 92 }, { h: 101, l: 95, volume: 110 }, { c: 91 }],
    recheck: [{ l: 99, c: 102, ma20: 100, volume: 80 }, { high20: 101, c: 103, volume: 120 }, { c: 99 }]
  }
  for (const t of tactics) {
    const [x, y, change] = cases[t.id]
    assert.equal(t.enter(x, y), true, t.id)
    assert.equal(t.exit(x, y, 1), false, t.id)
    assert.equal(t.exit({ ...x, ...change }, x, 2), true, t.id)
  }
})

test('按持仓天数到期，前一天不得提前退出', () => {
  const expiry = { rsifast: 5, bandback: 7, rsiturn: 10, cciturn: 7, beartrap: 7,
    snapback: 5, engulf: 7, outside: 10, recheck: 20 }
  for (const [id, days] of Object.entries(expiry)) {
    const x = { rsi2: 50, rsi14: 45, k14: 50, cci20: -30, c: 99, ma20: id === 'recheck' ? 98 : 100, low10: 90 }
    assert.equal(byId[id].exit(x, x, days - 1), false, id)
    assert.equal(byId[id].exit(x, x, days), true, id)
  }
})

test('放量对比昨日均额，缩量回踩沿用突破日前的通道上沿', () => {
  const bars = Array.from({ length: 105 }, (_, i) => [i * day, 100, 101, 99, 100, 100])
  bars.push([105 * day, 100, 110, 99, 106, 151], [106 * day, 106, 107, 101, 104, 90])
  const [prev, y, x] = features(bars).slice(-3)
  assert.equal(byId.cashbreak.enter(y, prev), true)
  assert.equal(byId.cashbreak.enter({ ...y, volume: 150 }, prev), false)
  assert.equal(byId.recheck.enter(x, y), true)
  assert.equal(byId.recheck.enter({ ...x, l: 102 }, y), false)
})

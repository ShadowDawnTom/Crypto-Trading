import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hour, universe } from './assets.mjs'
import { aggregate, plan, hit, prepareSwing, runSwing } from './swing.mjs'

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`)
const monday = Date.UTC(2026, 0, 5)

// 周日 20 点起算，首尾各留一根不完整周期。
function market(length) {
  return Array.from({ length }, (_, i) =>
    [monday + (i - 1) * 4 * hour, 100 + i, 103 + i, 99 + i, 101 + i])
}

test('按 UTC 零点和周一聚合，跳过首尾残段，保留周期内部的最高和最低价', () => {
  const bars = market(44)
  bars[3] = [bars[3][0], 103, 200, 50, 104]
  const days = aggregate(bars, false)
  assert.equal(days.length, 7)
  assert.deepEqual(days[0], [monday, 101, 200, 50, 107])
  assert.deepEqual(days[6], [monday + 144 * hour, 137, 145, 136, 143])
  assert.deepEqual(aggregate(bars, true), [[monday, 101, 200, 50, 143]])
})

test('日线和周线都不能静默跳过中间缺失的四小时行情', () => {
  const bars = market(128)
  bars.splice(61, 1)
  for (const weekly of [false, true]) assert.throws(() => aggregate(bars, weekly))
})

test('多空均须开盘越过密集带，止损取另一侧，3R 按含滑点入场价计算', () => {
  for (const side of [1, -1]) {
    const cue = { side, top: 101, bottom: 99, atr: 2 }
    assert.equal(plan(cue, 100, 10000), null)
    assert.equal(plan(cue, 100 + side, 10000), null)
    for (const cost of [1, 2]) {
      const open = 100 + 2 * side
      const p = plan(cue, open, 10000, false, cost)
      assert.equal(p.side, side)
      near(p.entry, open * (1 + side * 0.0005 * cost))
      near(p.stop, 100 - side)
      near(p.target, p.entry + 3 * (p.entry - p.stop))
      assert.ok(p.qty > 0 && p.qty * p.entry <= 750 + 1e-8)
    }
  }
  assert.equal(plan({ side: -1, top: 140, bottom: 101, atr: 2 }, 100, 10000, false), null)
})

test('缓冲止损在带外半个 ATR，距离不足时拓宽至 1.5 ATR 并缩小仓位', () => {
  for (const side of [1, -1]) {
    const cue = { side, top: 101, bottom: 99, atr: 2 }
    const open = 100 + 2 * side
    const normal = plan(cue, open, 10000)
    near(normal.stop, 100 - 2 * side)
    const wide = plan({ ...cue, atr: 6 }, open, 10000)
    near(wide.stop, wide.entry - 9 * side)
    near(wide.target, wide.entry + 27 * side)
    assert.ok(wide.qty > 0 && wide.qty < normal.qty)
    assert.ok(wide.qty * Math.abs(wide.entry - wide.stop) <= 50 + 1e-8)
  }
})

test('多空镜像检查触价、双触及跳空，开盘已越过目标时优先按目标成交', () => {
  for (const side of [1, -1]) {
    const stop = 100 - 2 * side
    const target = 100 + 6 * side
    const check = (open, high, low) => hit({ side, stop, target }, [monday, open, high, low, 100])
    assert.equal(check(100, 101, 99), null)
    assert.deepEqual(check(100, Math.max(target, 100), Math.min(target, 100)), { reason: 'target', price: target })
    assert.deepEqual(check(100, 106, 94), { reason: 'stop', price: stop })
    assert.deepEqual(check(stop - side, 110, 90), { reason: 'stop', price: stop - side })
    assert.deepEqual(check(target + side, 110, 90), { reason: 'target', price: target })
  }
})

test('日线确认和周线突破在相同截止时间的成交与净值不受未来行情影响', () => {
  const history = JSON.parse(readFileSync(new URL('./swing-history.json', import.meta.url), 'utf8'))
  const full = prepareSwing(history)
  // 截在一周中途，重新聚合日周线，让未收盘周和此后的资金费都无法参与计算。
  const end = history.end - 90 * 24 * hour
  const series = {}
  for (const s of universe) {
    const { bars, fees } = history.series[s]
    series[s] = { bars: bars.filter(([t]) => t < end), fees: fees.filter(([t]) => t < end) }
  }
  const cut = prepareSwing({ ...history, end, series })
  for (const config of [{ confirm: true, filter: true }, { weekly: true }]) {
    const result = runSwing(full, config, history.fundingStart, end)
    assert.ok(result.trades.length > 0)
    assert.deepEqual(result, runSwing(cut, config, history.fundingStart))
    near(result.net, result.trades.reduce((sum, p) => sum + p.pnl, 1_000_000))
    near(result.curve.at(-1), result.ret)
  }
})

// 用 121 个完整周预热，变化从周日最后一根开始。报价函数的序号 0 对应周一开盘。
function sample(days, quote) {
  const warmup = 121 * 42
  const start = monday - warmup * 4 * hour
  const series = {}
  for (const s of universe) {
    const bars = Array.from({ length: warmup + days * 6 }, (_, i) => {
      const value = i < warmup - 1 ? 100 : quote(s, i - warmup)
      const prices = Array.isArray(value) ? value : [value, value, value, value]
      return [start + i * 4 * hour, ...prices]
    })
    const fees = Array.from({ length: days * 3 }, (_, i) => [monday + i * 8 * hour, 8, 0.0001])
    series[s] = { bars, fees }
  }
  return prepareSwing({ start, fundingStart: monday, end: monday + days * 24 * hour, series })
}

test('正资金费多付空收，开仓时刻不结算，期末平仓计双边费用与滑点', () => {
  const data = sample(1, s => s === 'BTC' ? 101 : s === 'ETH' ? 99 : 100)
  for (const cost of [1, 2]) {
    const run = runSwing(data, { fixed: true }, monday, data.end, cost)
    assert.equal(run.trades.length, 2)
    for (const p of run.trades) {
      const side = p.s === 'BTC' ? 1 : -1
      const mark = 100 + side
      assert.equal(p.side, side)
      assert.equal(p.reason, 'end')
      assert.equal(p.to, data.end)
      near(p.entry, mark * (1 + side * 0.0005 * cost))
      near(p.exit, mark * (1 - side * 0.0005 * cost))
      near(p.funding, -side * p.qty * mark * 0.0001 * 2)
      near(p.fees, (p.entry + p.exit) * p.qty * 0.001 * cost)
      near(p.pnl, side * (p.exit - p.entry) * p.qty + p.funding - p.fees)
    }
    near(run.net - 1_000_000, run.trades.reduce((sum, p) => sum + p.pnl, 0))
  }
})

test('同根三笔止损只将后续新仓减半，已在场的第四笔仓位不变', () => {
  const data = sample(3, (s, i) => {
    if (i < 0 || s === 'BNB') return 101
    if (i === 0) return [101, 101, 99, 100]
    return s === 'BTC' && i >= 11 ? 102 : 100
  })
  const base = runSwing(data, { fixed: true }, monday)
  const reduced = runSwing(data, { fixed: true, reduce: true }, monday)
  const first = reduced.trades.filter(p => p.from === monday)
  assert.equal(first.filter(p => p.reason === 'stop' && p.pnl < 0).length, 3)
  assert.equal(first.find(p => p.s === 'BNB').reason, 'end')
  assert.deepEqual(first, base.trades.filter(p => p.from === monday))
  const next = reduced.trades.find(p => p.from > monday)
  assert.equal(next.s, 'BTC')
  assert.equal(next.reduced, true)
  near(next.qty * 2, base.trades.find(p => p.from === next.from && p.s === next.s).qty)
})

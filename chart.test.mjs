import test from 'node:test'
import assert from 'node:assert/strict'
import { candleView } from './charts.mjs'

// 每根 K 线和每条均线使用不同数值，便于发现任意一条线错位。
function source(hours) {
  const bars = Array.from({ length: 24 }, (_, i) => [100 + i, 103 + i, 99 + i, 102 + i])
  const lines = ['MA20', 'EMA20', 'MA60', 'EMA60', 'MA120', 'EMA120'].map((name, j) => ({
    name, dash: !!(j % 2), color: 'color' + j, values: bars.map((bar, i) => 10 * j + i)
  }))
  return { key: 'BTC' + hours, interval: hours * 3600000, end: Date.UTC(2026, 0, 1), bars, lines }
}

test('平移和缩放同时对齐 K 线、六条均线和最后收盘时间', () => {
  for (const hours of [1, 4]) {
    const input = source(hours)
    const view = candleView(input, 13.6, 3.2)
    assert.equal(view.count, 14)
    assert.equal(view.offset, 3)
    assert.equal(view.end, input.end - 3 * input.interval)
    assert.equal(view.key, input.key)
    assert.deepEqual(view.bars, input.bars.slice(7, 21))
    assert.deepEqual(view.lines, input.lines.map(line => ({ ...line, values: line.values.slice(7, 21) })))
  }
})

test('最小视窗停在最新或最早一根，放大显示范围不能超出全部历史', () => {
  const input = source(4)
  for (const [count, offset, width, shift] of [[0, -5, 12, 0], [1, 99, 12, 12], [99, 99, 24, 0]]) {
    const view = candleView(input, count, offset)
    assert.equal(view.count, width)
    assert.equal(view.offset, shift)
    assert.equal(view.end, input.end - shift * input.interval)
    assert.deepEqual(view.bars, input.bars.slice(24 - shift - width, 24 - shift))
  }
})

test('切换视窗不改动原始行情，全量显示也返回独立切片', () => {
  const input = source(1)
  const original = structuredClone(input)
  candleView(input, 12, 8)
  const view = candleView(input, 24, 0)
  view.bars.pop()
  view.lines[0].values.pop()
  view.lines[0].name = '测试'
  assert.deepEqual(input, original)
})

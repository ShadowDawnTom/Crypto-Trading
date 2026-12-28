import test from 'node:test'
import assert from 'node:assert/strict'
import { compare, moving } from './indicators.mjs'

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} ≠ ${expected}`)
}

test('同一起点归零，按历史高点计算最大回撤，超额用百分点', () => {
  const result = compare([100, 200, 150, 180], [100, 100, 90, 120])
  assert.deepEqual(result.series, [0, 100, 50, 80])
  assert.equal(result.change, 80)
  assert.equal(result.excess, 60)
  assert.equal(result.drawdown, -25)
  assert.equal(result.downCount, 1)
  near(result.defense, -15)
})

test('基准两次下跌，中间的反弹不参与抗跌表现', () => {
  const result = compare([100, 95, 200, 180], [100, 90, 100, 80])
  assert.equal(result.downCount, 2)
  near(result.defense, (0.95 * 0.9 - 0.9 * 0.8) * 100)
  assert.equal(compare([2, 1], [2, 1]).defense, 0)
})

test('没有下跌样本时抗跌表现为空，单调上行无回撤', () => {
  const result = compare([1, 2, 3], [1, 1, 2])
  assert.equal(result.downCount, 0)
  assert.equal(result.defense, null)
  assert.equal(result.drawdown, 0)
})

test('价格缺失、非正、非有限或样本数不匹配时不做比较', () => {
  for (const invalid of [[1], [1, 2, 3], [1, 0], [1, -1], [1, Infinity], [1, NaN], [1, null], Array(2)]) {
    assert.equal(compare(invalid, [1, 2]), null)
    assert.equal(compare([1, 2], invalid), null)
  }
  assert.equal(compare([1], [1]), null)
})

test('六线按周期成对输出，MA 保留空窗，EMA 以首价递推', () => {
  const result = moving([1, 2, 3, 4, 5], [2, 3, 4])
  assert.deepEqual(result.lines.map(line => line.name), ['MA2', 'EMA2', 'MA3', 'EMA3', 'MA4', 'EMA4'])
  assert.deepEqual(result.lines[2].values, [null, null, 2, 3, 4])
  assert.deepEqual(result.lines[3].values, [1, 1.5, 2.25, 3.125, 4.0625])
  assert.equal(result.close, 5)
  assert.equal(result.trend, '多头')
  assert.equal(result.slope, '向上')
  assert.equal(result.position, '上方')
})

test('六线极差除以本根收盘价，大幅扩大才标为发散', () => {
  const result = moving([10, 10, 10, 10, 20], [2, 3, 4])
  near(result.spread, (10 + 10 * 2 / 3 - 12.5) / 20 * 100)
  assert.equal(result.previous, 0)
  assert.equal(result.phase, '发散')
  const contraction = moving([10, 10, 10, 10, 20, 20, 20], [2, 3, 4])
  near(contraction.spread, 12.5)
  near(contraction.previous, 25)
  assert.equal(contraction.phase, '过渡')
  assert.equal(contraction.position, '线间')
  assert.equal(contraction.trend, '交织')
})

test('空头排列、向下斜率与价格在线下分别可判定', () => {
  const result = moving([10, 9, 8, 7, 6], [2, 3, 4])
  assert.equal(result.position, '下方')
  assert.equal(result.trend, '空头')
  assert.equal(result.slope, '向下')
})

test('默认最长周期额外需要一根，低价横盘不产生方向', () => {
  assert.equal(moving(Array(120).fill(1)), null)
  const result = moving(Array(121).fill(0.00031))
  assert.equal(result.phase, '密集')
  assert.equal(result.position, '线间')
  assert.equal(result.trend, '交织')
  assert.equal(result.slope, '走平')
})

test('周期、阈值、历史收盘价异常时不给形态', () => {
  const prices = [1, 2, 3, 4, 5]
  for (const invalid of [[2, 2, 3], [1, 2], [0, 2, 4], [1, 2.5, 4], [3, 2, 1]]) {
    assert.equal(moving(prices, invalid), null)
  }
  assert.equal(moving(prices, [2, 3, 4], 3, 3), null)
  assert.equal(moving(prices, [2, 3, 4], -1), null)
  assert.equal(moving([1, 2, 3, 0, 5], [2, 3, 4]), null)
})

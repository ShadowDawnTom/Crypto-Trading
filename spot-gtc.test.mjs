import test from 'node:test'
import assert from 'node:assert/strict'
import { gtcStudy } from './spot-gtc.mjs'

const hour = 3600000
const day = 24 * hour
const from = Date.UTC(2025, 11, 1)
const to = Date.UTC(2026, 11, 1)
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`)

// 固定横盘，费率在最后一天从 8 小时转为 1 小时再转为 4 小时。
function sample(v20 = 1e9) {
  const gate = new Map()
  const bars = [], marks = [], fees = []
  for (let t = from - 20 * day; t < to; t += day) {
    gate.set(t, { MSTRX: { t, o: 100, h: 100, c: 100, v20 } })
    bars.push([t, 1, 1, 1e9])
  }
  for (let t = from; t < to; t += hour) marks.push([t, 1, 1, 1])
  for (let t = from; t <= to - day; t += 8 * hour) fees.push([t, 8, 0])
  for (let i = 23; i >= 16; i--) fees.push([to - i * hour, 1, 0])
  for (let i = 12; i >= 4; i -= 4) fees.push([to - i * hour, 4, 0])
  return { gate, raw: { symbol: 'GTCUSDT', from, to, bars, marks, fees } }
}

test('现货限额同步约束两腿，期末计退出成本但不假设能全额成交', () => {
  const { gate, raw } = sample(10000)
  const r = gtcStudy(gate, raw)
  near(r.fees, 365 * 100 * 0.006)
  near(r.net, 1e6 - r.fees)
  assert.equal(r.limited, 365)
  assert.equal(r.orders, 730)
  assert.equal(r.exitLimited, true)
  assert.equal(r.breaches, 0)
})

test('首次开仓前不收资金费，逐小时按旧仓与标记价结算负费率', () => {
  const { gate, raw } = sample(10000)
  raw.fees[0][2] = 0.01
  raw.fees.at(-4)[2] = -0.02
  raw.marks[raw.marks.length - 16] = [to - 16 * hour, 1.2, 1.2, 1]
  const r = gtcStudy(gate, raw)
  near(r.funding, -0.02 * 36500 * 1.2)
  near(r.net, 1e6 - r.fees + r.funding)
  near(r.withoutFunding, r.ret - r.funding / 1e4)
})

test('空头卖出款不计收益，空头标记价暴涨耗尽保证金时停止估值', () => {
  const { gate, raw } = sample()
  const r = gtcStudy(gate, raw)
  near(r.net, 1e6 - r.fees)
  raw.marks[1][2] = 4
  assert.throws(() => gtcStudy(gate, raw), /保证金/)
})

test('历史时间错位、费率缺失或现货缺口均拒绝回测', () => {
  const { gate, raw } = sample()
  for (const key of ['fees', 'marks', 'bars']) {
    assert.throws(() => gtcStudy(gate, { ...raw, [key]: raw[key].slice(1) }))
  }
  gate.delete(from - day)
  assert.throws(() => gtcStudy(gate, raw), /MSTRX/)
})

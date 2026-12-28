import test from 'node:test'
import assert from 'node:assert/strict'
import { day } from './spot-engine.mjs'
import { pairStudy } from './spot-pairs.mjs'

const start = Date.UTC(2025, 0, 1)
const end = Date.UTC(2026, 11, 26)
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} ≠ ${b}`)

// 所有币先保持同涨幅和同报价，仅改变需要判断的日期。主样本与代币样本分别造数。
function market(token = false) {
  const symbols = token ? ['MSTRX', 'BTC', 'ETH'] : ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'LINK', 'ADA']
  const days = new Map()
  for (let t = (token ? end - 365 * day : start) - day; t < end; t += day) {
    const row = {}
    for (const s of symbols) row[s] = { o: 100, c: 100, ret30: 0.07, v20: 1e9,
      marks: Array.from({ length: token ? 1 : 6 }, () => [100, 100]) }
    days.set(t, row)
  }
  return days
}

test('同涨幅空仓，固定方向的平价组合只损失交易成本和逐日借用费', () => {
  const list = pairStudy(market(), market(true))
  assert.equal(list.length, 11)
  for (const r of list) {
    assert.equal(r.from, r.interval === '4H' ? start : end - 365 * day)
    assert.equal(r.to, end)
    if (r.name.startsWith('多 ')) {
      near(r.ret, -(r.fees + r.borrow) / 10_000)
      assert.ok(r.stress < r.annual && r.peak <= 50 + 1e-8)
    } else assert.equal(r.orders, 0)
    assert.equal(r.over, false)
    assert.equal(r.exitLimited, false)
  }
})

test('昨日确定方向与容量，成交较难的一腿限额同时约束两腿，期末扣费并标出无法即时结清', () => {
  const gate = market(true)
  const prior = gate.get(end - 2 * day)
  prior.MSTRX.ret30 = 0.09
  prior.MSTRX.v20 = 100_000
  const today = gate.get(end - day)
  today.MSTRX.ret30 = -0.5
  today.MSTRX.c = 110
  today.BTC.c = 95
  const r = pairStudy(market(), gate).find(row => row.name === 'MSTRX / BTC')
  // 初始两腿各成交 1000，收盘多头赚 100、空头赚 50，期末按剩余市值 2050 扣费。
  near(r.borrow, 1000 * 0.05 / 365)
  near(r.fees, 4050 * 0.0015)
  near(r.ret, (150 - r.fees - r.borrow) / 10_000)
  near(r.stress, (150 - r.fees - 1000 * 0.15 / 365) / 10_000)
  assert.equal(r.limited, 1)
  assert.equal(r.orders, 2)
  assert.equal(r.exitLimited, true)
})

test('反向持仓逐根盯市，空头盘中急涨后回落也会记录回撤和敞口越界', () => {
  const days = market()
  days.get(end - 2 * day).ETH.ret30 = 0.1
  days.get(end - day).BTC.marks[1] = [350, 100]
  const r = pairStudy(days, market(true)).find(row => row.name === 'BTC / ETH')
  assert.ok(r.dd < -60 && r.peak > 100 && r.principalPeak > 100)
  assert.equal(r.over, true)
  near(r.ret, -(r.fees + r.borrow) / 10_000)
})

test('GTC 有完整样本才纳入两种方案，日线缺口不能跳过', () => {
  const days = market()
  const gate = market(true)
  for (const row of gate.values()) row.GTC = { ...row.ETH }
  const rows = pairStudy(days, gate).filter(row => row.name.includes('GTC'))
  assert.equal(rows.length, 2)
  assert.ok(rows.some(row => row.orders > 0) && rows.some(row => row.orders === 0))
  delete gate.get(end - 3 * day).GTC
  assert.throws(() => pairStudy(days, gate), /历史不足.*GTC/)
})

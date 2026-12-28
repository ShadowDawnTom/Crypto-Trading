import test from 'node:test'
import assert from 'node:assert/strict'
import { spotDays, runSpot, day } from './spot-engine.mjs'
import { auditSpot } from './spot-audit.mjs'

const from = Date.UTC(2025, 11, 31)
const cut = from + day
const to = cut + 2 * day
const tick = day / 6
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, `${a} ≠ ${b}`)

// 开仓前留足成交均额预热期。日线和四小时用同一开收盘基准，便于单独核对期末费用。
function market(venue = 'binance') {
  const n = venue === 'binance' ? 6 : 1
  const rows = () => Array.from({ length: 23 * n }, (_, i) =>
    [from - 20 * day + i * day / n, 100, 100, 100, 100, 1e9])
  return spotDays({ venue, end: to, series: { BTC: rows(), ETH: rows() } })
}

test('切分保留昨日仓位和现金，只统计切分后四小时峰谷，并保留对冲亏损的正贡献', () => {
  const days = market()
  // 昨日盘中高点高于统计期内高点，切分后不能沿用旧峰值。
  Object.assign(days.get(from).BTC, { c: 120, marks: [[180, 100], [120, 120], ...Array(4).fill([120, 120])] })
  Object.assign(days.get(cut).BTC, { o: 130, c: 125, marks: [[130, 120], [80, 70], ...Array(4).fill([125, 80])] })
  days.get(cut).ETH.marks = [[100, 100], [110, 95], ...Array(4).fill([100, 100])]
  const run = runSpot(days, { decide: ({ first }) => first ? { BTC: 0.4, ETH: 0.2 } : null }, from, to, { detail: true })
  const audit = auditSpot(days, run, from, to, cut)
  const cash = 1_000_000 - 600_000 * 1.0005 * 1.001
  near(audit.initial, cash + 680_000)
  assert.equal(audit.peakAt, cut + tick)
  assert.equal(audit.troughAt, cut + 2 * tick)
  near(audit.dd, -180_000 / (cash + 720_000) * 100)
  near(audit.lowDD, -250_000 / (cash + 720_000) * 100)
  near(audit.loss.BTC, -200_000)
  near(audit.loss.ETH, 20_000)
  near(audit.pnl.BTC, 400_000 * 0.9995 * 0.999 - 480_000)
  near(audit.pnl.ETH, 200_000 * 0.9995 * 0.999 - 200_000)
  near(audit.curve[1], 20_000 / audit.initial * 100)
  near(audit.curve.at(-1), (run.net / audit.initial - 1) * 100)
  near(audit.drawdown[1], audit.dd)
  near(audit.drawdown[2], (run.net / (cash + 720_000) - 1) * 100)
})

test('切分首日跳空卖出旧币再买新币，按日收盘复核压力成本和全段净值', () => {
  const days = market('gate')
  Object.assign(days.get(cut).BTC, { o: 90, l: 90, marks: [[100, 90]] })
  const decide = ({ t }) => t === from ? { BTC: 0.4 } : t === cut ? { ETH: 0.3 } : null
  const run = runSpot(days, { decide }, from, to, { detail: true, cost: 2 })
  const full = auditSpot(days, run, from, to, from, 2)
  near(full.net, run.net)
  near(full.dd, run.dd)
  near(full.lowDD, run.lowDD)
  for (const [s, value] of Object.entries(run.pnl)) near(full.pnl[s], value)
  const audit = auditSpot(days, run, from, to, cut, 2)
  near(audit.pnl.BTC, 360_000 * 0.999 * 0.998 - 400_000)
  near(audit.pnl.ETH, run.pnl.ETH)
  assert.equal(audit.peakAt, cut)
  assert.equal(audit.troughAt, to)
  near(audit.loss.BTC + audit.loss.ETH, run.net - audit.initial)
  near(audit.drawdown.at(-1), audit.dd)
  assert.throws(() => auditSpot(days, run, from, to, cut), /对账/)
})

test('开盘卖完后净值不再变化，谷底时间取首根四小时收盘', () => {
  const days = market()
  const decide = ({ t }) => t === from ? { BTC: 0.4 } : {}
  const run = runSpot(days, { decide }, from, to, { detail: true })
  const audit = auditSpot(days, run, from, to, cut)
  assert.equal(audit.peakAt, cut)
  assert.equal(audit.troughAt, cut + tick)
  near(audit.loss.BTC, -400_000 * (1 - 0.9995 * 0.999))
  near(audit.dd, audit.ret)
})

test('空仓可正常复核，缺少明细、分币结算损坏或起点错位时拒绝出表', () => {
  const days = market()
  const empty = runSpot(days, { decide: () => null }, from, to, { detail: true })
  const audit = auditSpot(days, empty, from, to, cut)
  assert.deepEqual(audit.curve, [0, 0, 0])
  assert.deepEqual(audit.drawdown, [0, 0, 0])
  assert.deepEqual(audit.loss, {})
  assert.deepEqual(audit.pnl, {})
  assert.throws(() => auditSpot(days, empty, from, to, cut + 1), /范围/)
  const run = runSpot(days, { decide: () => ({ BTC: 0.2 }) }, from, to, { detail: true })
  assert.throws(() => auditSpot(days, { ...run, fills: [] }, from, to, cut), /完整/)
  run.pnl.BTC += 1
  assert.throws(() => auditSpot(days, run, from, to, cut), /对账/)
})

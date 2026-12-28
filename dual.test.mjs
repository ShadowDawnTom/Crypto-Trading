import test from 'node:test'
import assert from 'node:assert/strict'
import { hour } from './assets.mjs'
import { prepare, setup } from './dual.mjs'
import { createAccount, step } from './engine.mjs'

const flat = price => [price, price, price, price]
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`)

// 默认按 4 小时生成横盘行情，偏移量按小时计，方便对齐两个周期的收盘时刻。
function market(stride = 4, offset = 0) {
  return Array.from({ length: 154 }, (_, i) => ({
    t: Date.UTC(2026, 0, 1) + (offset + i * stride) * hour,
    BTC: flat(100), ETH: flat(100), SOL: flat(100), BNB: flat(100)
  }))
}

test('密集区须收盘突破，下一根开盘回到上沿则放弃，不能用本根涨幅追买', () => {
  const rows = market()
  rows[149].BTC = [100, 103, 99, 100]
  assert.equal(setup(rows.slice(0, 150), 'BTC').breakout, undefined)
  rows[149].BTC = flat(102)
  rows[150].BTC = [100, 120, 99, 120]
  const bars = prepare(rows)
  assert.deepEqual(bars[149].cues.BTC.breakout, { level: 100, stop: 100 })
  assert.deepEqual(step(createAccount('cluster', 10_000), bars, 150), [])
  bars[150].BTC = [101]
  const [fill] = step(createAccount('cluster', 10_000), bars, 150)
  near(fill.price, 101 * 1.0005)
  assert.deepEqual(step(createAccount('pullback', 10_000), bars, 150), [])
})

test('第一次触及 MA20 并收回才可入场，第二次回踩不补，收盘跌破上移的 MA20 才退出', () => {
  const rows = market()
  rows[149].BTC = flat(102)
  rows[150].BTC = [102, 102, 100, 101]
  rows[151].BTC = [101, 102, 100, 102]
  rows[152].BTC = [102, 102, 100, 100.2]
  const bars = prepare(rows)
  near(bars[150].cues.BTC.retest.stop, 100.15)
  assert.equal(bars[151].cues.BTC.retest, undefined)
  const account = createAccount('pullback', 10_000)
  assert.equal(step(account, bars, 151)[0].side, 'buy')
  assert.deepEqual(step(account, bars, 152), [])
  assert.match(step(account, bars, 153)[0].reason, /20 线/)
  rows[150].BTC = [102, 102, 99, 99]
  const failed = prepare(rows)
  assert.equal(failed[150].cues.BTC.retest, undefined)
  assert.equal(failed[151].cues.BTC.retest, undefined)
})

test('1H 突破不能借用未收盘的 4H 多头，同一时刻两根收盘后才确认回踩', () => {
  const hourly = market(1)
  hourly[149].BTC = flat(102)
  hourly[150].BTC = flat(102)
  hourly[151].BTC = [102, 102, 100, 101]
  hourly[152].BTC = flat(101)
  // 第 150 号大周期从第 148 小时开始，到第 152 小时结束。
  const higher = market(4, 148 - 150 * 4)
  higher[150].BTC = flat(102)
  const bars = prepare(hourly, prepare(higher))
  assert.ok(bars[149].cues.BTC.breakout)
  assert.equal(bars[149].cues.BTC.confirmed, false)
  assert.equal(bars[150].cues.BTC.confirmed, false)
  assert.equal(bars[151].cues.BTC.confirmed, true)
  const account = createAccount('multi', 10_000)
  assert.deepEqual(step(account, bars, 150), [])
  assert.deepEqual(step(account, bars, 151), [])
  assert.match(step(account, bars, 152)[0].reason, /首次回踩/)
  assert.throws(() => prepare(hourly, prepare(higher.slice(0, 150))), /对齐/)
})

test('突破止损守原下沿，风险超过 5% 时采用更紧的保护价，跳空按开盘成交', () => {
  for (const [open, close, stop, reason] of [[102, 99, 100, /密集区/], [110, 104, 110 * 1.0005 * 0.95, /5%/]]) {
    const rows = market()
    rows[149].BTC = flat(102)
    rows[150].BTC = [open, open, close, close]
    rows[151].BTC = flat(97)
    const bars = prepare(rows)
    const account = createAccount('cluster', 10_000)
    step(account, bars, 150)
    near(account.positions.BTC.stop, stop)
    const [sell] = step(account, bars, 151)
    assert.match(sell.reason, reason)
    near(sell.price, 97 * 0.9995)
  }
})

test('3R 以含滑点买价为基准，盘中冲高不卖，收盘恰到目标后按次根开盘和双边成本结算', () => {
  for (const [stress, fee, slip] of [[false, 0.001, 0.0005], [true, 0.002, 0.001]]) {
    const rows = market()
    const entry = 102 * (1 + slip)
    const target = entry + 3 * (entry - 100)
    rows[149].BTC = flat(102)
    rows[150].BTC = [102, 120, 99, 100]
    rows[151].BTC = [100, target, 100, target]
    rows[152].BTC = flat(109)
    const bars = prepare(rows)
    const account = createAccount('cluster', 10_000)
    const [buy] = step(account, bars, 150, stress)
    near(account.positions.BTC.target, target)
    near(buy.fee, 750 * fee)
    assert.deepEqual(step(account, bars, 151, stress), [])
    const [sell] = step(account, bars, 152, stress)
    const gross = 750 / entry * 109 * (1 - slip)
    assert.match(sell.reason, /3R/)
    near(sell.fee, gross * fee)
    near(sell.pnl, gross * (1 - fee) - 750 * (1 + fee))
    near(account.cash, account.capital + sell.pnl)
    assert.deepEqual(account.positions, {})
  }
})

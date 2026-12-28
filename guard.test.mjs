import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createAccount, step } from './engine.mjs'
import { contrast, study } from './portfolio.mjs'

const period = 4 * 3600000
const flat = price => [price, price, price, price]
const guarded = () => ({ ...createAccount('donchian', 10000), guard: true })

// 前一根 ETH 收盘给出突破信号，BTC 单独控制是否允许开仓。
function market() {
  const bars = Array.from({ length: 125 }, (_, i) => ({
    t: Date.UTC(2025, 0, 1) + i * period,
    BTC: flat(100), ETH: flat(100), SOL: flat(100), BNB: flat(100)
  }))
  bars[120].ETH = flat(110)
  return bars
}

test('BTC 必须严格站上前 120 根收盘均线，本根行情和更早的第 121 根都不能改变过滤结果', () => {
  const bars = market()
  bars[0].BTC = flat(1)
  bars[121].BTC = [100, 200, 90, 190]
  assert.deepEqual(step(guarded(), bars, 121), [])
  assert.equal(step(createAccount('donchian', 10000), bars, 121)[0].symbol, 'ETH')
  bars[1].BTC = flat(120)
  assert.deepEqual(step(guarded(), bars, 121), [])
  bars[1].BTC = flat(80)
  const expected = step(guarded(), bars, 121)
  assert.equal(expected[0].symbol, 'ETH')
  bars[121].BTC = [100]
  assert.deepEqual(step(guarded(), bars.slice(0, 122), 121), expected)
  // 小数报价累加有尾差，横盘不能被误判为站上均线。
  for (const bar of bars) bar.BTC = flat(100.3)
  assert.deepEqual(step(guarded(), bars, 121), [])
})

test('仅持仓后收盘浮盈达到 2% 才启用保护，回落到 1% 后按下一开盘成交', () => {
  const bars = market()
  bars[119].BTC = flat(80)
  const account = guarded()
  const [buy] = step(account, bars, 121)
  assert.ok(!account.positions.ETH.protected)
  bars[121].ETH = [100, 110, 100, buy.price * 1.01]
  assert.deepEqual(step(account, bars, 122), [])
  assert.ok(!account.positions.ETH.protected)
  bars[122].ETH = flat(buy.price * 1.02)
  assert.deepEqual(step(account, bars, 123), [])
  assert.equal(account.positions.ETH.protected, true)
  // BTC 此时已跌破均线，不允许新开仓，但仍须执行保护卖出。
  bars[123].BTC = flat(90)
  bars[123].ETH = flat(buy.price * 1.01)
  bars[124].ETH = [98, 110, 97, 110]
  const [sell] = step(account, bars, 124)
  assert.equal(sell.side, 'sell')
  assert.match(sell.reason, /保护/)
  assert.equal(sell.price, 98 * 0.9995)
  assert.ok(sell.pnl < 0)
  assert.deepEqual(account.positions, {})
})

test('两段评估无重叠，原组合复现留出期净值，保护版独立计费和建账', () => {
  const bars = JSON.parse(readFileSync(new URL('./history.json', import.meta.url), 'utf8'))
  const validation = JSON.parse(readFileSync(new URL('./validation.json', import.meta.url), 'utf8'))
  const studyResult = study(bars)
  const ids = studyResult.rows.slice(0, 3).map(row => row.id)
  const early = contrast(validation, ids)
  assert.throws(() => contrast(validation, [ids[0], ids[0], ids[1]]))
  assert.ok(validation.at(-1).t < bars[0].t || bars.at(-1).t < validation[0].t)
  assert.ok(early.end <= studyResult.start || early.start >= studyResult.end)
  // 只借用分界线以前的 150 根作为预热，首笔成交从留出期第一根开始。
  const holdout = bars.slice(-180 * 6 - 150)
  const result = contrast(holdout, ids)
  assert.equal(result.start, studyResult.split)
  assert.equal(result.end, studyResult.end)
  const [base, guard] = result.runs
  assert.deepEqual(base.series, studyResult.combined.series)
  assert.equal(base.net, studyResult.combined.net)
  assert.equal(base.dd, studyResult.combined.dd)
  assert.notDeepEqual(guard.series, base.series)
  for (const run of [...early.runs, ...result.runs]) {
    assert.equal(run.series[0], 0)
    assert.ok(run.fees > 0 && run.exits >= run.wins)
    assert.equal(run.winRate, run.exits ? 100 * run.wins / run.exits : null)
  }
  assert.deepEqual(contrast(holdout, ids), result)
})

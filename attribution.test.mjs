import test from 'node:test'
import assert from 'node:assert/strict'
import { attribution } from './attribution.mjs'
import { createAccount, equity, step } from './engine.mjs'
import { universe } from './assets.mjs'

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`)

test('多个策略持有同一币种，平仓和剩余持仓分别扣除自己的实际费用', () => {
  const trades = [
    { symbol: 'ETH', side: 'buy', qty: 2, price: 100, fee: 1 },
    { symbol: 'ETH', side: 'buy', qty: 3, price: 110, fee: 2 },
    { symbol: 'ETH', side: 'sell', qty: 2, price: 120, fee: 3, pnl: 36 }
  ]
  const accounts = [{ positions: {} }, { positions: { ETH: { qty: 3, price: 110 } } }]
  const rows = attribution(trades, accounts, { ETH: [130, 140, 109, 115] })
  assert.deepEqual(rows.map(row => row.symbol), universe)
  assert.deepEqual(rows[1], {
    symbol: 'ETH', buys: 2, exits: 1, wins: 1, realized: 36, open: 13, fees: 6, pnl: 49
  })
  assert.throws(() => attribution(trades, accounts, {}), /收盘价/)
  assert.throws(() => attribution(trades.slice(1), accounts, {}), /持仓不符/)
})

test('空仓不要求行情，未成交币种也有零值记录', () => {
  const rows = attribution([], [createAccount('trend', 1000)])
  assert.deepEqual(rows, universe.map(symbol => ({
    symbol, buys: 0, exits: 0, wins: 0, realized: 0, open: 0, fees: 0, pnl: 0
  })))
})

test('按标准及压力成本分别撮合，分币合计等于账户净值减本金', () => {
  const bars = Array.from({ length: 123 }, (_, i) => ({
    t: Date.UTC(2025, 0, 1) + i * 14400000,
    BTC: [100, 100, 100, 100], ETH: [100, 100, 100, 100],
    SOL: [100, 100, 100, 100], BNB: [100, 100, 100, 100]
  }))
  // 两个策略同时买入，BTC 止损卖出，ETH 继续持有。
  bars[120].BTC = bars[120].ETH = [100, 110, 100, 110]
  bars[121].BTC = [110, 110, 100, 100]
  bars[121].ETH = [110, 120, 110, 120]
  bars[122].ETH = [120, 130, 120, 130]
  for (const stress of [false, true]) {
    const accounts = [createAccount('trend', 20_000), createAccount('donchian', 50_000)]
    const trades = [121, 122].flatMap(i => accounts.flatMap(a => step(a, bars, i, stress)))
    const rows = attribution(trades, accounts, bars[122])
    assert.equal(rows[0].exits, 2)
    assert.equal(rows[0].wins, 0)
    assert.equal(rows[0].open, 0)
    assert.equal(rows[1].buys, 2)
    assert.equal(rows[1].exits, 0)
    near(rows[1].open, trades.filter(t => t.symbol === 'ETH')
      .reduce((sum, t) => sum + (130 - t.price) * t.qty - t.fee, 0))
    near(rows.reduce((sum, row) => sum + row.fees, 0), trades.reduce((sum, t) => sum + t.fee, 0))
    near(rows.reduce((sum, row) => sum + row.pnl, 0),
      accounts.reduce((sum, a) => sum + equity(a, bars[122]) - a.capital, 0))
  }
})

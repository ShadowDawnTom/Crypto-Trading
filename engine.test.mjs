import test from 'node:test'
import assert from 'node:assert/strict'
import { createAccount, equity, step, strategies } from './engine.mjs'

const period = 4 * 60 * 60 * 1000
const monday = Date.UTC(2025, 0, 6)
const symbols = ['BTC', 'ETH', 'SOL', 'BNB']
const flat = value => [value, value, value, value]
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`)

// 下标 121 固定为周一零点，便于定位使用哪个收盘价和开盘价。
function market() {
  return Array.from({ length: 170 }, (_, i) => ({
    t: monday + (i - 121) * period,
    BTC: flat(100), ETH: flat(100), SOL: flat(100), BNB: flat(100)
  }))
}

test('四个等额仓位计入双边滑点、手续费与净值，亏损边界下一根开盘止损', () => {
  const rows = market()
  for (const symbol of symbols) {
    rows[120][symbol] = flat(101)
    rows[121][symbol] = flat(110)
  }
  const account = createAccount('trend', 100_000)
  const buys = step(account, rows, 121)
  assert.equal(buys.length, 4)
  for (const buy of buys) {
    assert.equal(buy.side, 'buy')
    near(buy.price, 110 * 1.0005)
    near(buy.price * buy.qty, 7500)
    near(buy.fee, 7.5)
    assert.equal(buy.t, monday)
  }
  near(account.cash, 69970)
  near(equity(account, rows[121]), 69970 + 30000 / 1.0005)
  for (const symbol of symbols) {
    rows[121][symbol][3] = buys[0].price * 0.95
    rows[122][symbol] = flat(90)
  }
  const sells = step(account, rows, 122)
  assert.equal(sells.length, 4)
  assert.deepEqual(account.positions, {})
  for (const sell of sells) {
    assert.equal(sell.side, 'sell')
    assert.match(sell.reason, /5%/)
    near(sell.price, 90 * 0.9995)
    near(sell.fee, sell.price * sell.qty * 0.001)
  }
  near(account.cash, 69970 + 30000 * (90 * 0.9995) / (110 * 1.0005) * 0.999)
  near(account.cash, account.capital + sells.reduce((sum, trade) => sum + trade.pnl, 0))
})

test('浮盈超过总上限时不强制卖出，也不给新币加仓', () => {
  const rows = market()
  rows[120].BTC = flat(101)
  rows[121].BTC = [100, 1000, 100, 1000]
  rows[122].BTC = flat(1000)
  rows[121].ETH = flat(101)
  const account = createAccount('trend', 10_000)
  const [buy] = step(account, rows, 121)
  assert.deepEqual(step(account, rows, 122), [])
  assert.equal(account.positions.BTC.qty, buy.qty)
  assert.equal(account.positions.ETH, undefined)
})

test('唐奇安排除信号自身，用前 55 根的高与前 20 根的低', () => {
  const rows = market()
  rows[65].BTC[1] = 102
  rows[120].BTC = [100, 105, 100, 101]
  const account = createAccount('donchian', 10_000)
  assert.deepEqual(step(account, rows, 121), [])
  rows[121].BTC = [101, 110, 100, 106]
  rows[122].BTC = [102, 102, 99, 99]
  const [buy] = step(account, rows, 122)
  assert.equal(buy.symbol, 'BTC')
  assert.equal(buy.side, 'buy')
  const [sell] = step(account, rows, 123)
  assert.equal(sell.side, 'sell')
  assert.match(sell.reason, /20/)
})

test('布林超跌后回到中轨退出，未回归则持满 12 根退出，重启后滚动窗口可复现', () => {
  const rows = market()
  for (let i = 120; i < 134; i++) rows[i].BTC = flat(90)
  const account = createAccount('reversion', 10_000)
  assert.equal(step(account, rows, 121)[0].side, 'buy')
  const copy = JSON.parse(JSON.stringify(account))
  assert.deepEqual(step(copy, rows, 121), [])
  const bounce = structuredClone(rows)
  bounce[121].BTC[3] = 100
  assert.match(step(copy, bounce, 122)[0].reason, /中轨/)
  for (let i = 122; i < 133; i++) assert.deepEqual(step(account, rows, i), [])
  const restored = JSON.parse(JSON.stringify(account))
  const sell = step(account, rows, 133)
  assert.match(sell[0].reason, /12/)
  assert.deepEqual(step(restored, rows.slice(12, 134), 121), sell)
  assert.deepEqual(restored, account)
})

test('轮动只在周一零点换仓，按 42 根收益选出站上 MA120 的第一名', () => {
  const rows = market()
  rows[78].ETH = flat(90)
  rows[120].ETH = flat(101)
  rows[120].BTC = flat(105)
  const account = createAccount('rotation', 10_000)
  const [buy] = step(account, rows, 121)
  assert.equal(buy.symbol, 'ETH')
  near(buy.qty * buy.price, 3000)
  rows[126].SOL = flat(110)
  rows[162].SOL = flat(120)
  for (let i = 122; i < 163; i++) assert.deepEqual(step(account, rows, i), [])
  const trades = step(account, rows, 163)
  assert.deepEqual(trades.map(trade => [trade.side, trade.symbol]), [['sell', 'ETH'], ['buy', 'SOL']])
  assert.deepEqual(Object.keys(account.positions), ['SOL'])
  near(trades[1].qty * trades[1].price, (10_000 + trades[0].pnl) * 0.30)
})

test('日动量用 84 根收益，日内仍检查止损，无动量时次日退出', () => {
  const rows = market()
  rows[36].ETH = flat(110)
  rows[120].ETH = flat(101)
  rows[120].SOL = flat(101)
  rows[120].BNB = flat(101)
  rows[121].SOL = [100, 100, 94, 94]
  const account = createAccount('momentum', 10_000)
  assert.deepEqual(step(account, rows, 121).map(order => order.symbol), ['SOL', 'BNB'])
  assert.equal(step(account, rows, 122)[0].symbol, 'SOL')
  for (let i = 123; i < 127; i++) assert.deepEqual(step(account, rows, i), [])
  assert.equal(step(account, rows, 127)[0].symbol, 'BNB')
  assert.deepEqual(account.positions, {})
})

test('五种策略只读固定窗口和成交开盘价，不依赖当前高低收或未来行情', () => {
  for (const { id } of strategies) {
    const rows = market()
    rows[120].BTC = flat(id === 'reversion' ? 90 : 110)
    const expected = step(createAccount(id, 1000), rows, 121)
    assert.equal(expected.length, 1)
    const short = rows.slice(0, 122)
    for (const symbol of symbols) short[121][symbol] = [100]
    assert.deepEqual(step(createAccount(id, 1000), [null, ...short], 122), expected)
  }
})

test('拒绝无效参数、历史缺口和缺价，失败不留下部分成交', () => {
  assert.throws(() => createAccount('unknown', 1), RangeError)
  assert.throws(() => createAccount('trend', NaN), RangeError)
  const rows = market()
  const account = createAccount('trend', 10_000)
  assert.throws(() => step(account, rows, 120), RangeError)
  rows[120].BTC = flat(110)
  rows[121].BNB = [0]
  assert.throws(() => step(account, rows, 121), RangeError)
  rows[121].BNB = flat(100)
  rows[35].t += period
  assert.throws(() => step(account, rows, 121), RangeError)
  assert.deepEqual(account, createAccount('trend', 10_000))
})

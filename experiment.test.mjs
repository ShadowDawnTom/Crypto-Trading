import test from 'node:test'
import assert from 'node:assert/strict'
import { createAccount, step } from './engine.mjs'

const flat = value => [value, value, value, value]
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`)

// 下标 121 对应周一 UTC 零点。上根收盘往前 7、14、20 天分别是下标 78、36、0。
function market() {
  return Array.from({ length: 164 }, (_, i) => ({
    t: Date.UTC(2025, 0, 6) + (i - 121) * 4 * 60 * 60 * 1000,
    BTC: flat(100), ETH: flat(100), SOL: flat(100), BNB: flat(100)
  }))
}

test('双周期与 20 日动量各自排除零涨幅，低于 MA120 的币即使上涨也不买', () => {
  const rows = market()
  rows[120].BTC = rows[0].BTC = flat(103)
  rows[120].ETH = rows[78].ETH = flat(102)
  rows[120].SOL = rows[36].SOL = flat(102)
  rows[0].BNB = rows[36].BNB = rows[78].BNB = flat(80)
  rows[120].BNB = flat(99)
  const picks = id => step(createAccount(id, 10_000), rows, 121).map(order => order.symbol)
  assert.deepEqual(picks('confirm'), ['BTC'])
  assert.deepEqual(picks('slow'), ['ETH', 'SOL'])
})

test('四种实验只用已收盘的四小时行情，当前根只有开盘价也能得到相同成交', () => {
  const rows = market()
  rows[120].BTC = flat(102)
  rows[121].BTC = [103, 105, 60, 60]
  rows[121].ETH = [100, 150, 100, 150]
  const short = rows.slice(0, 121)
  short.push({ t: rows[121].t, BTC: [103], ETH: [100], SOL: [100], BNB: [100] })
  for (const id of ['slow', 'confirm', 'leaders', 'weeklyPair']) {
    const expected = step(createAccount(id, 10_000), short, 121)
    assert.deepEqual(expected.map(fill => fill.symbol), ['BTC'])
    near(expected[0].price, 103 * 1.0005)
    assert.deepEqual(step(createAccount(id, 10_000), rows, 121), expected)
  }
})

test('双强按 14 日涨幅选前二，日调仓和周调仓都先卖落榜币，保留原仓数量', () => {
  const rows = market()
  // SOL 在三个候选币中收盘价最低，但相对 14 天前涨幅最大。周二 ETH 反超。
  rows[36].SOL = flat(95)
  rows[120].BTC = flat(104)
  rows[120].ETH = flat(103)
  rows[120].SOL = flat(101)
  for (const i of [126, 162]) {
    rows[i].BTC = flat(104)
    rows[i].ETH = flat(107)
    rows[i].SOL = flat(102)
  }
  for (const [id, next] of [['leaders', 127], ['weeklyPair', 163]]) {
    const account = createAccount(id, 10_000)
    const buys = step(account, rows, 121)
    assert.deepEqual(buys.map(fill => fill.symbol), ['BTC', 'SOL'])
    for (const fill of buys) near(fill.price * fill.qty, 1500)
    const btc = account.positions.BTC.qty
    for (let i = 122; i < next; i++) assert.deepEqual(step(account, rows, i), [])
    const fills = step(account, rows, next)
    assert.deepEqual(fills.map(f => [f.side, f.symbol]), [['sell', 'SOL'], ['buy', 'ETH']])
    assert.equal(account.positions.BTC.qty, btc)
    assert.deepEqual(Object.keys(account.positions), ['BTC', 'ETH'])
  }
})

test('双倍成本同时作用于买卖滑点与手续费，非调仓时止损也计入净盈亏', () => {
  const rows = market()
  rows[120].BTC = flat(102)
  rows[121].BTC = [100, 100, 94, 94]
  rows[122].BTC = flat(93)
  for (const [stress, fee, slip] of [[false, 0.001, 0.0005], [true, 0.002, 0.001]]) {
    const account = createAccount('weeklyPair', 10_000)
    const [buy] = step(account, rows, 121, stress)
    const [sell] = step(account, rows, 122, stress)
    const proceeds = 1500 / (100 * (1 + slip)) * 93 * (1 - slip)
    near(buy.price, 100 * (1 + slip))
    near(buy.fee, 1500 * fee)
    near(sell.price, 93 * (1 - slip))
    near(sell.fee, proceeds * fee)
    near(sell.pnl, proceeds * (1 - fee) - 1500 * (1 + fee))
    near(account.cash, account.capital + sell.pnl)
    assert.deepEqual(account.positions, {})
  }
})

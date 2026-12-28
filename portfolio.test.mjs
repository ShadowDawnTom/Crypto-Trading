import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { advance, rank, study, valueBook } from './portfolio.mjs'

const period = 4 * 3600000
const split = 150 + 550 * 6
const capital = 1_000_000
const ids = ['trend', 'donchian', 'momentum']
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} ≠ ${expected}`)

test('四币两年时间连续，前 550 天单独排名与完整研究一致，组合只取前三名', () => {
  const bars = JSON.parse(readFileSync(new URL('./history.json', import.meta.url), 'utf8'))
  assert.equal(bars.length, split + 180 * 6)
  assert.equal(bars[0].t % period, 0)
  for (const [i, bar] of bars.entries()) {
    assert.equal(bar.t, bars[0].t + i * period)
    for (const s of ['BTC', 'ETH', 'SOL', 'BNB']) {
      const [o, h, l, c] = bar[s]
      assert.ok([o, h, l, c].every(n => Number.isFinite(n) && n > 0))
      assert.ok(h >= Math.max(o, c) && l <= Math.min(o, c))
    }
  }
  assert.throws(() => study(bars.slice(1)))
  const result = study(bars)
  assert.equal(result.start, bars[150].t)
  assert.equal(result.split, bars[split].t)
  assert.equal(result.end, bars.at(-1).t + period)
  // 物理移除留出期，逐一核对训练指标和最终顺序，避免用留出期重新挑选策略。
  const trained = rank(bars.slice(0, split), split)
  assert.equal(new Set(trained.map(row => row.id)).size, 5)
  assert.deepEqual(result.rows.map(({ test, ...row }) => row), trained)
  for (const [i, row] of trained.entries()) {
    near(row.score, row.train.ret - 1.5 * Math.abs(row.train.dd))
    if (i) assert.ok(row.score <= trained[i - 1].score)
  }
  near(result.combined.net, result.rows.slice(0, 3).reduce((sum, row) => sum + row.test.net, 0))
  const btcQty = 300000 / (bars[split].BTC[0] * 1.0005)
  near(result.btc.net, 699700 + btcQty * bars.at(-1).BTC[3])
  for (const metric of [result.combined, result.btc]) {
    assert.equal(metric.series.length, 181)
    near(metric.series[0], 0)
    near(metric.series.at(-1), 100 * (metric.net / capital - 1))
  }
})

// 下标 121 为 UTC 04:00，确保日动量在启动和随后两根都不调仓。
function market(length) {
  const start = Date.UTC(2025, 0, 8, 4) - 121 * period
  return Array.from({ length }, (_, i) => ({
    t: start + i * period, BTC: [100, 100, 100, 100], ETH: [100, 100, 100, 100],
    SOL: [100, 100, 100, 100], BNB: [100, 100, 100, 100]
  }))
}

test('留出期从现金开始，单次开平仓按实际成交额计双边费用和滑点', () => {
  const bars = market(split + 180 * 6)
  bars[split].BTC = [100, 102, 100, 102]
  bars[split + 1].BTC = [101, 101, 100, 100]
  bars[split + 2].BTC = [99, 100, 99, 100]
  const { rows } = study(bars)
  const i = rows.findIndex(row => row.id === 'trend')
  const initial = i === 0 ? 333333.34 : 333333.33
  const buy = initial * 0.075
  const sell = buy / (101 * 1.0005) * 99 * 0.9995
  const result = rows[i].test
  assert.equal(result.sells, 1)
  assert.equal(result.wins, 0)
  near(result.fees, (buy + sell) * 0.001)
  near(result.net, initial - buy * 1.001 + sell * 0.999)
  near(result.dd, result.ret)
})

test('启动按最新价入账，同一根内重新估值不再成交，恢复补算与逐根执行一致', () => {
  const bars = market(124)
  bars[120].BTC = [100, 110, 100, 110]
  bars[121].BTC = [110, 120, 110, 120]
  const start = bars[121].t + 5400000
  const book = advance(null, bars.slice(0, 122), ids, start)
  assert.deepEqual(book.accounts.map(a => a.capital), [333333.34, 333333.33, 333333.33])
  assert.equal(book.trades.length, 2)
  for (const trade of book.trades) {
    assert.equal(trade.t, start)
    assert.equal(trade.mode, '启动')
    near(trade.price, 120 * 1.0005)
  }
  const amount = (333333.34 + 333333.33) * 0.075
  const cash = capital - amount * 1.001
  const qty = amount / (120 * 1.0005)
  bars[121].BTC = [110, 120, 90, 90]
  const mark = valueBook(book, bars[121], start + 1)
  near(mark.cash, cash)
  near(mark.net, cash + qty * 90)
  near(mark.dd, 100 * (mark.net / capital - 1))
  assert.deepEqual(advance(book, bars.slice(0, 122), ids, start + 1), book)

  // 停机期间第一次开盘触发止损，恢复时不能用更晚的价格成交。
  bars[122].BTC = [91, 98, 91, 98]
  const snapshot = JSON.stringify(book)
  const online = advance(book, bars.slice(0, 123), ids, bars[122].t)
  const continuous = advance(online, bars.slice(1), ids, bars[123].t)
  const restored = advance(JSON.parse(snapshot), bars.slice(1), ids, bars[123].t)
  assert.equal(JSON.stringify(book), snapshot)
  assert.equal(restored.trades.length, 4)
  assert.deepEqual(restored.accounts, continuous.accounts)
  assert.deepEqual(restored.curve, continuous.curve)
  near(restored.curve[1][1], cash + qty * 90)
  near(restored.curve[2][1], cash + qty * 91 * 0.9995 * 0.999)
  for (const trade of restored.trades.slice(2)) {
    assert.equal(trade.mode, '补算')
    assert.equal(trade.t, bars[122].t)
    near(trade.price, 91 * 0.9995)
  }
  assert.deepEqual(advance(restored, bars, ids, bars[123].t + 1), restored)
})

test('不接受重复策略、错位行情、缺失时段或损坏的账本', () => {
  const bars = market(124)
  const input = bars.slice(0, 122)
  const now = bars[121].t
  assert.throws(() => advance(null, input, ['trend', 'trend', 'momentum'], now))
  assert.throws(() => advance(null, input, ids, now + period))
  const book = advance(null, input, ids, now)
  assert.throws(() => advance(book, bars.slice(2), ids, bars[123].t))
  assert.throws(() => advance(book, input, [...ids].reverse(), now))
  book.accounts[0].cash = null
  assert.throws(() => advance(book, input, ids, now))
})

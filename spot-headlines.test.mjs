import test from 'node:test'
import assert from 'node:assert/strict'
import { aggregate, tone } from './spot-headlines.mjs'

const first = '2024-12-20T00:00:00'
const last = '2026-12-25T23:59:59'
const outside = '2026-12-26T00:00:00'
const post = (id, rendered, date_gmt = first, modified_gmt = date_gmt) =>
  ({ id, title: { rendered }, date_gmt, modified_gmt, link: 'https://bitcoinmagazine.com/news/' + id })

test('资金流、价格、风险按标题分类，双向、预测、疑问与否定不猜方向', () => {
  for (const title of ['Spot ETFs see net inflows', 'Company buys BTC', 'Bitcoin rallies']) {
    assert.equal(tone(title), 1)
  }
  for (const title of ['BTC falls below $50k', 'Exchange hacked', 'ETF outflows']) {
    assert.equal(tone(title), -1)
  }
  for (const title of ['Bitcoin surges despite ETF outflows', 'Bitcoin could crash',
    'Does BTC rebound?', 'It wasn&#8217;t a hack', 'Bitcoin podcast']) assert.equal(tone(title), 0)
})

test('修订不能回填，晚于截止的版本排除，零新闻日连续，原文只保留分类链接', () => {
  const result = aggregate([
    post(1, 'Bitcoin rises', first, '2024-12-21T00:00:00'),
    post(2, 'ETF outflows', first, '2024-12-19T22:00:00'),
    post(3, 'Bitcoin rises', last, outside),
    post(4, 'Bitcoin podcast', last),
    post(5, 'Bitcoin falls', outside),
    post(6, 'Bitcoin falls', '2024-12-19T23:59:59', first)
  ])
  assert.equal(result.published, 4)
  assert.equal(result.moved, 1)
  assert.equal(result.excluded, 1)
  assert.equal(result.days.length, 736)
  const [a, b, c] = result.days
  assert.equal(a.t, Date.parse(first + 'Z'))
  assert.equal(a.total, 1)
  assert.equal(a.downUrl, post(2).link)
  assert.equal(a.upUrl, null)
  assert.equal(b.upUrl, post(1).link)
  assert.equal(b.t, a.t + 86400000)
  assert.equal(c.total, 0)
  assert.equal(result.days.at(-1).total, 1)
  assert.equal(result.days.at(-1).up, 0)
  assert.equal(JSON.stringify(result).includes('Bitcoin rises'), false)
})

test('重复、时间错误和缺少原文的记录不允许静默跳过', () => {
  const p = post(1, 'Bitcoin rises')
  assert.throws(() => aggregate([p, p]), /重复/)
  assert.throws(() => aggregate([{ ...p, modified_gmt: '2025-02-29T00:00:00' }]), /时间/)
  assert.throws(() => aggregate([{ ...p, link: 'http://example.org' }]), /链接/)
})

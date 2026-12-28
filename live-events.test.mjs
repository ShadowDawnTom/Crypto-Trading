import test from 'node:test'
import assert from 'node:assert/strict'
import { getLiveEvents } from './live-events.mjs'

const release = Date.UTC(2026, 11, 9, 19)
const day = 86400000
const post = (id, title, date_gmt, modified_gmt = date_gmt) =>
  ({ id, title: { rendered: title }, date_gmt, modified_gmt })

// 模拟 RSS 和官网文章，虚构时刻只测试时间边界，测试不访问真实数据源。
function item(at) {
  const date = new Date(at)
  const ymd = date.toISOString().slice(0, 10).replaceAll('-', '')
  return `<item><title>Federal Reserve issues FOMC statement</title>
    <link><![CDATA[https://www.federalreserve.gov/newsevents/pressreleases/monetary${ymd}a.htm]]></link>
    <pubDate><![CDATA[${date.toUTCString()}]]></pubDate></item>`
}

function source({ posts = [], edits = [], rss = item(release), html } = {}) {
  return async url => {
    if (url.endsWith('.xml')) return new Response('<rss>' + rss + '</rss>')
    if (url.endsWith('.htm')) {
      assert.ok(html, '已核实或未来决议不应读取新正文')
      return new Response(html)
    }
    const rows = new URL(url).searchParams.has('modified_after') ? edits : posts
    return Response.json(rows, { headers: { 'x-wp-total': String(rows.length) } })
  }
}

test('同一篇只计最新版本，旧文改动推迟，未发布和未完成的修订不能进入快照', async () => {
  const today = '2026-12-09T18:00:00'
  const old = '2026-12-08T23:59:00'
  const future = '2026-12-09T19:00:01'
  const posts = [post(1, 'BTC falls', old), post(2, 'ETF inflows', future), post(3, 'Podcast', old)]
  const edits = [post(1, 'BTC rises', old, today), post(4, 'ETF outflows', '2025-01-01T00:00:00', today),
    post(5, 'Exchange hacked', old, future)]
  const result = await getLiveEvents(release, source({ posts, edits }))
  assert.equal(result.ok, true)
  assert.equal(result.days.length, 5)
  assert.deepEqual(result.days.at(-1), { t: Date.UTC(2026, 11, 9), total: 2, up: 1, down: 1 })
  assert.equal(result.days.at(-2).total, 1)
  assert.equal(result.fed.at, Date.UTC(2026, 11, 10))
  assert.equal(result.fed.bp, 25)
})

test('提前一毫秒不可读，明日开盘满三十天失效，先前正式声明按时间选择', async () => {
  const feed = source({ rss: item(Date.UTC(2026, 9, 28, 18)) + item(release) })
  const before = await getLiveEvents(release - 1, feed)
  assert.equal(before.ok, true)
  assert.equal(before.fed, null)
  assert.equal((await getLiveEvents(release + 29 * day, feed)).fed.bp, 25)
  assert.equal((await getLiveEvents(release + 30 * day, feed)).fed, null)
})

test('新增声明按官网正文识别方向和幅度，不把后面的异议当正式决定', async () => {
  const at = release + 5 * day
  for (const [verb, amount, expected] of [['lower', 'by 1/2 percentage point to', -50],
    ['raise', 'by 1/4\u202fpercentage point to', 25], ['maintain', 'at', 0]]) {
    const html = `<p>The Committee decided to ${verb} the target range for the federal funds rate ${amount} 3 to 3-1/4 percent.</p>`
    const result = await getLiveEvents(at, source({ rss: item(at), html: html + 'One voter preferred a rate cut.' }))
    assert.equal(result.ok, true)
    assert.equal(result.fed.bp, expected)
  }
})

test('声明或新闻无法核实时明确报错，不把缺失当中性', async () => {
  const at = release + day
  const unverified = await getLiveEvents(at, source({ rss: item(at), html: 'Unavailable' }))
  assert.equal(unverified.ok, false)
  assert.match(unverified.error, /美联储/)
  const missing = await getLiveEvents(at, source({ posts: [post(1, 'BTC falls', 'invalid')] }))
  assert.equal(missing.ok, false)
  assert.match(missing.error, /Bitcoin Magazine/)
  assert.deepEqual(missing.days, [])
})

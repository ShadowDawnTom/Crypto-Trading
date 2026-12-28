import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { day } from './spot-engine.mjs'
import { loadWatch, advanceWatch, watchSummary } from './spot-watch.mjs'

const end = Date.UTC(2024, 11, 30)
const start = end + day
const tick = day / 6
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, `${a} ≠ ${b}`)

function bar(t) {
  const p = 2000 + (t - end) / tick
  return [t, p, p + 1, p, p + 1, 1e9]
}

// 每个测试有独立的临时目录，原始样本和模拟账本都不会触及真实文件。
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'spot-watch-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = pathToFileURL(dir + sep)
  const rows = Array.from({ length: 201 * 6 }, (_, i) => bar(end + (i - 201 * 6) * tick))
  const series = Object.fromEntries(['BTC', 'ETH', 'SOL', 'BNB', 'PAXG'].map(s => [s, rows]))
  await writeFile(new URL('spot-binance.json', root), JSON.stringify({ venue: 'binance', end, series }), 'utf8')
  return root
}

// 只按请求的时间范围构造交易所响应，不访问网络。
async function quote(url) {
  const q = new URL(url).searchParams
  const a = +q.get('startTime'), b = +q.get('endTime') + 1
  assert.equal(q.get('interval'), '4h')
  assert.equal(b % day, 0)
  const page = Array.from({ length: (b - a) / tick }, (_, i) => {
    const [t, o, h, l, c, v] = bar(a + i * tick)
    return [t, o, h, l, c, 0, t + tick - 1, v]
  })
  return { ok: true, json: async () => page }
}

test('下一零点启动，日末结算预扣离场成本，跨年不卖仓，重启与同日轮询不重复记账', async t => {
  const root = await fixture(t)
  let book = await loadWatch(end + tick, root)
  assert.equal(book.data.series.BTC.length, 1200)
  assert.equal(watchSummary(book).start, start)
  book = await advanceWatch(book, start + day - 1, quote)
  const first = watchSummary(book)
  assert.equal(first.net, 1e6)
  assert.equal(first.orders, 0)
  assert.ok(first.target.BTC > 0)
  const year = start + day
  book = await advanceWatch(book, year, quote)
  const a = watchSummary(book)
  assert.equal(a.orders, 4)
  assert.ok(a.fills.every(f => f.buy && f.t === start))
  assert.equal(a.ytd, 0)
  near(a.net, a.cash + a.fills.reduce((sum, f) => sum + f.qty * 2012 * 0.9995 * 0.999, 0))
  near(a.cash / a.net + Object.values(a.weights).reduce((n, w) => n + w, 0), 1)
  book = await advanceWatch(book, year + day + tick, async url => {
    assert.equal(+new URL(url).searchParams.get('startTime'), year)
    return quote(url)
  })
  const b = watchSummary(book)
  near(b.ytd, 100 * (b.net / a.net - 1))
  near(b.ret, 100 * (b.net / b.capital - 1))
  assert.equal(b.orders, 4)
  assert.deepEqual(watchSummary(await loadWatch(year + day, root)), b)
  assert.equal(await advanceWatch(book, year + day, assert.fail), book)
  const text = await readFile(book.file, 'utf8')
  assert.equal(JSON.stringify(JSON.parse(text)) + '\n', text)
})

test('补齐多日行情时缺一根或末根未收盘，旧对象和磁盘快照都不变', async t => {
  const root = await fixture(t)
  const book = await loadWatch(end, root)
  const original = await readFile(book.file, 'utf8')
  for (const breakPage of [p => p.pop(), p => p.at(-1)[6]++]) {
    await assert.rejects(advanceWatch(book, start + 2 * day, async url => {
      const res = await quote(url)
      if (url.includes('PAXG')) breakPage(await res.json())
      return res
    }), /PAXG/)
    assert.equal(watchSummary(book).end, end)
    assert.equal(await readFile(book.file, 'utf8'), original)
  }
  const resumed = await advanceWatch(book, start + 2 * day, quote)
  assert.equal(watchSummary(resumed).orders, 4)
})

test('账本内容被改动时，恢复和续写都保留损坏现场', async t => {
  const root = await fixture(t)
  const book = await loadWatch(end, root)
  const raw = JSON.parse(await readFile(book.file, 'utf8'))
  raw.data.start += day
  const broken = JSON.stringify(raw) + '\n'
  await writeFile(book.file, broken, 'utf8')
  await assert.rejects(loadWatch(start, root), /校验失败/)
  await assert.rejects(advanceWatch(book, start, quote), /已变化/)
  assert.equal(await readFile(book.file, 'utf8'), broken)
})

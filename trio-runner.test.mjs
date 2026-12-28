import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { day } from './spot-engine.mjs'
import { traded } from './spot-trio.mjs'
import { pricesNow, lastDay, readTrio, saveTrio, trioTracker } from './trio-runner.mjs'

const end = Date.UTC(2026,11,26)
const now = Date.UTC(2026,11,26,15)
const tick = day / 6
const quotes = (at,price = 100) => traded.map(s => ({ symbol:s+'USDT', closeTime:at, lastPrice:String(price) }))

/** 只清理本例的临时账本。若写入中断遗留了临时文件，目录非空会让测试失败。 */
async function ledger(t) {
  const dir = await mkdtemp(join(tmpdir(),'trio-runner-'))
  const file = pathToFileURL(join(dir,'模拟账本.json'))
  t.after(async () => {
    try { await unlink(file) } catch (error) { if (error.code !== 'ENOENT') throw error }
    await rmdir(dir)
  })
  return file
}

test('五币报价必须齐全，偏离本机时钟满五分钟即失效', async t => {
  t.mock.method(Date,'now',() => now)
  const get = rows => pricesNow(async () => Response.json(rows))
  const fresh = await get(quotes(now - 299999).reverse())
  assert.equal(fresh.at,now)
  assert.deepEqual(fresh.prices,Object.fromEntries(traded.map(s => [s,100])))
  for (const bad of [{closeTime:now-300000},{closeTime:now+300000},{lastPrice:'0'},{lastPrice:'Infinity'}]) {
    const rows = quotes(now)
    Object.assign(rows[0],bad)
    await assert.rejects(get(rows),/报价过期或缺失/)
  }
  await assert.rejects(get(quotes(now).slice(1)),/报价过期或缺失/)
  await assert.rejects(pricesNow(async () => new Response(null,{status:429})),/HTTP 429/)
})

// 模拟币安 4 小时线，第六列数量和第八列成交额刻意不同，便于检查限额单位。
function candles(from,to) {
  return Array.from({length:(to-from)/tick},(_,i) => {
    const at = from+i*tick
    return [at,'100','110','99',String(100+i%6),'4',at+tick-1,'400']
  })
}

test('跨页补齐至 UTC 零点前一毫秒，只取最后一个完整日，不改历史样本', async t => {
  t.mock.method(Date,'now',() => now)
  const from = end-166*day
  const raw = { end:from, series:{BTC:[]} }
  const ranges = []
  const x = await lastDay(raw,end,async url => {
    const q = new URL(url).searchParams
    assert.equal(q.get('symbol'),'BTCUSDT')
    assert.equal(q.get('interval'),'4h')
    const a = Number(q.get('startTime')), b = Number(q.get('endTime'))
    ranges.push([a,b])
    return Response.json(candles(a,b+1))
  })
  assert.deepEqual(ranges,[[from,end-day-1],[end-day,end-1]])
  assert.equal(x.BTC.t,end-day)
  assert.equal(x.BTC.c,105)
  assert.equal(x.BTC.volume,2400)
  assert.equal(x.BTC.v20,2400)
  assert.deepEqual(raw.series.BTC,[])
})

test('拒绝日线倒退、未来、非整日、缺线及开收时间错位', async t => {
  t.mock.method(Date,'now',() => now)
  const raw = { end:end-day, series:{BTC:[]} }
  for (const bad of [end-2*day,end+day,end+1]) {
    await assert.rejects(lastDay(raw,bad,async () => assert.fail('越界不应请求行情')),/日线边界/)
  }
  const rows = candles(raw.end,end)
  const check = page => lastDay(raw,end,async () => Response.json(page))
  await assert.rejects(check(rows.slice(1)),/日线不完整/)
  for (const field of [0,6]) {
    const shifted = structuredClone(rows)
    shifted[2][field]++
    await assert.rejects(check(shifted),/行情时间异常/)
  }
})

/** 所有服务都注入离线响应，固定日以前的预热数据只读项目公开样本。 */
async function offline(url) {
  const {pathname} = new URL(url)
  if (pathname === '/api/v3/ticker/24hr') return Response.json(quotes(Date.now(),Date.now()===now ? 100 : 101))
  if (pathname === '/wp-json/wp/v2/posts') return Response.json([],{headers:{'x-wp-total':'0'}})
  if (pathname === '/feeds/press_monetary.xml') return new Response(
    '<rss><item><title>Federal Reserve issues FOMC statement</title>' +
    '<link>https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm</link>' +
    '<pubDate>Wed, 09 Dec 2026 19:00:00 GMT</pubDate></item></rss>')
  assert.fail('意外请求 '+pathname)
}

test('跨日时沿用收盘前消息，快照太旧则等消息恢复再执行且只执行一次', async t => {
  let clock = end + day - 5 * 60000
  t.mock.method(Date,'now',() => clock)
  const file = await ledger(t)
  let blocked = false
  const tracker = trioTracker(async url => {
    const {pathname,searchParams} = new URL(url)
    if (pathname==='/api/v3/klines') {
      return Response.json(candles(+searchParams.get('startTime'),+searchParams.get('endTime')+1))
    }
    if (blocked && pathname==='/wp-json/wp/v2/posts') return new Response(null,{status:503})
    return offline(url)
  },file)
  const initial = await tracker.update()
  assert.equal(initial.preview.at,clock)
  blocked = true
  clock += 6 * 60000
  const next = await tracker.update()
  assert.equal(next.decided,end+day)
  assert.equal(next.newsOK,false)
  assert.deepEqual(next.signal.news,initial.preview)
  clock += day
  const waiting = await tracker.update()
  assert.equal(waiting.decided,end+day)
  assert.match(waiting.message,/暂不换仓/)
  assert.equal(waiting.days.length,3)
  blocked = false
  clock += 60000
  const restored = await tracker.update()
  assert.equal(restored.decided,end+2*day)
  assert.equal(restored.newsOK,true)
  assert.equal(restored.signal.at,clock)
  clock += 60000
  assert.deepEqual((await tracker.update()).signal,restored.signal)
  assert.equal((await readTrio(file)).signals.length,3)
})

test('首次启动写入独立账本，重启只盯市，不重复决策', async t => {
  let clock = now
  t.mock.method(Date,'now',() => clock)
  const file = await ledger(t)
  assert.equal(await readTrio(file),null)
  const tracker = trioTracker(offline,file)
  assert.equal(tracker.current().paused,true)
  const view = await tracker.update()
  assert.equal(view.paused,false)
  assert.equal(view.newsOK,true)
  assert.equal(view.preview.day,end+day)
  const first = await readTrio(file)
  assert.equal(first.started,now)
  assert.equal(first.decided,end)
  assert.equal(first.net,1_000_000)
  assert.equal(first.signals.length,1)
  assert.equal(first.accounts.length,3)
  assert.equal(first.prices.BTC,100)
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')).data,first)

  clock += 60000
  const restart = trioTracker(offline,file)
  assert.equal((await restart.update()).paused,false)
  const latest = await readTrio(file)
  assert.equal(latest.at,clock)
  assert.equal(latest.started,first.started)
  assert.equal(latest.prices.BTC,101)
  assert.deepEqual(latest.signals,first.signals)
  assert.deepEqual(latest.accounts,first.accounts)
  assert.equal(latest.days.length,1)

  await t.test('重启后遇到过期报价，保留上次净值和更新时间', async sub => {
    sub.mock.method(console,'warn',() => {})
    const stale = async url => url.includes('/ticker/24hr') ? Response.json(quotes(clock-300000)) : offline(url)
    const paused = await trioTracker(stale,file).update()
    assert.equal(paused.paused,true)
    assert.equal(paused.at,latest.at)
    assert.equal(paused.net,latest.net)
    assert.deepEqual(await readTrio(file),latest)
  })

  await t.test('旧进程和误判首次启动均不能覆盖新版本', async () => {
    for (const previous of [first,null]) {
      await assert.rejects(saveTrio(file,{...latest,at:clock+1},previous),/其他进程修改/)
    }
    assert.deepEqual(await readTrio(file),latest)
  })

  await t.test('复读校验版本、时间、现金、总权益与非有限数，写入失败不动原件', async () => {
    const badCash = structuredClone(latest)
    badCash.accounts[0].cash--
    // 让净值算术上对得上，单独验证模拟账户不允许负仓位。
    const short = structuredClone(latest)
    short.accounts[0].cash += latest.prices.BTC
    short.accounts[0].pos.BTC = {qty:-1,flow:latest.prices.BTC}
    const badPrice = {prices:{...latest.prices,BTC:0}}
    for (const bad of [badCash,short,badPrice,{version:0},{at:clock+30001},{decided:end+day},
      {net:1},{net:NaN},{net:undefined},{net:String(latest.net)}]) {
      await assert.rejects(saveTrio(file,{...latest,...bad},latest),/校验失败|对账失败|异常数值/)
      assert.deepEqual(await readTrio(file),latest)
    }
  })

  await t.test('摘要不匹配或文件截断时停更，拒绝重建覆盖', async sub => {
    const damaged = await ledger(sub)
    sub.mock.method(console,'warn',() => {})
    const changed = JSON.parse(await readFile(file,'utf8'))
    changed.data.started--
    for (const text of [JSON.stringify(changed)+'\n','{"digest":']) {
      await writeFile(damaged,text,'utf8')
      await assert.rejects(readTrio(damaged))
      await assert.rejects(saveTrio(damaged,latest,null))
      const paused = await trioTracker(offline,damaged).update()
      assert.equal(paused.paused,true)
      assert.equal(await readFile(damaged,'utf8'),text)
    }
  })
})

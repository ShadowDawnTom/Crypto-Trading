import test from 'node:test'
import assert from 'node:assert/strict'
import { bulletin, upcoming } from './bulletin.mjs'
import { calendar } from './calendar.mjs'
import { cryptoCalendar } from './crypto-calendar.mjs'
import { hour } from './assets.mjs'

const now = Date.UTC(2026, 11, 26, 12)
const item = {
  title:'主网中断', at:now - 3 * hour, source:'链捕手', url:'https://www.chaincatcher.com/article/123',
  priority:'重大', score:88, reasons:['涉及网络中断','多来源同题报道'],
  corroboration:[{ source:'PANews', url:'https://www.panewslab.com/zh/articles/456' }],
  stance:'潜在压力', category:'安全', symbols:['ETH']
}
const feed = {
  updated:now, sources:[{ name:'链捕手', ok:true }], events:[],
  items:[
    { ...item, title:'昨日公告', at:now - 24 * hour, score:90 },
    item,
    { ...item, title:'最新行情', at:now - 300000, priority:'一般', score:20, stance:'双向观察' },
    { ...item, title:'过期', at:now - 169 * hour },
    { ...item, title:'尚未发布', at:now + hour }
  ]
}
const titles = html => [...html.matchAll(/<h3>([^<]+)<\/h3>/g)].map(m => m[1])

test('默认先看近 24 小时，按分值排序，旧消息有明确分界，原始列表不改变', () => {
  const copy = structuredClone(feed)
  const html = bulletin(feed, {}, now)
  assert.deepEqual(titles(html), ['主网中断','最新行情','昨日公告'])
  assert.match(html, /近 24 小时 2 条/)
  assert.match(html, /至少 24 小时/)
  assert.match(html, /5 分钟前 · 2026-12-26 19:55/)
  assert.match(html, /重大 · 88 分/)
  assert.match(html, /评分依据 · 涉及网络中断/)
  assert.match(html, /多来源同题报道/)
  assert.match(html, /href="https:\/\/www.panewslab.com\/zh\/articles\/456"/)
  assert.match(html, /链捕手 · 原文/)
  assert.deepEqual(feed, copy)
})

test('级别筛选与分页独立，最新动态保留按影响筛选和时间排序', () => {
  const html = bulletin(feed, { newsMode:'important', topic:'重大', limit:1 }, now)
  assert.deepEqual(titles(html), ['主网中断'])
  assert.match(html, /data-load>加载更多 · 还剩 1 条/)
  assert.match(bulletin(feed, { topic:'重要' }, now), /data-topic="全部">查看全部/)
  assert.deepEqual(titles(bulletin(feed, { newsMode:'latest' }, now)), ['最新行情','主网中断','昨日公告'])
  assert.deepEqual(titles(bulletin(feed, { newsMode:'latest', topic:'双向观察' }, now)), ['最新行情'])
})

test('旧缓存没有评分时仍显示原文，过滤伪造来源、凭证、脚本及异常端口', () => {
  const legacy = { title:'未打分的快讯', at:now, source:'链捕手', url:item.url }
  const html = bulletin({ items:[legacy] }, {}, now)
  assert.match(html, /未评级/)
  assert.match(html, /历史缓存/)
  assert.match(html, /<a href=/)
  const urls = ['https://www.chaincatcher.com.evil.invalid/', 'http://chaincatcher.com/',
    'https://evil@chaincatcher.com/', 'https://gate.com/', 'https://chaincatcher.com:7000/', 'javascript:void(0)']
  const items = urls.map(url => ({ ...item, url, reasons:['<script>'], corroboration:[{ source:'PANews', url }] }))
  assert.doesNotMatch(bulletin({ ...feed, items }, {}, now), /<a href=|<script>/)
})

test('未来日历按事件时间显示，保留宏观、项目日程与媒体预告的来源', () => {
  const data = { ...feed, events:[...calendar, ...cryptoCalendar], items:[{ ...item, plan:{ at:now + hour } }] }
  const list = upcoming(data, now)
  assert.equal(list[0].kind, '媒体预告')
  const html = bulletin(data, { newsMode:'future', limit:100 }, now)
  assert.deepEqual(titles(html), list.map(r => r.title))
  assert.doesNotMatch(html, /评分依据|未评级/)
  for (const row of list) assert.ok(html.includes('href="' + row.url + '"'), row.url)
})

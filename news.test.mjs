import test from 'node:test'
import assert from 'node:assert/strict'
import { classify, combine, parseNews, planned, prioritize } from './news.mjs'
import { upcoming } from './bulletin.mjs'

// 固定在北京时间 12 月 31 日 23:50，不依赖测试机的时区或当天日期。
const now = Date.UTC(2026, 11, 31, 15, 50)
const day = 86400000

test('中文 RSS 按发布时区解析，跨年预告使用北京时间并清理正文标签', () => {
  const xml = `<rss><channel><item>
    <title><![CDATA[以太坊主网升级公告]]></title>
    <link>https://www.chaincatcher.com/article/123</link>
    <description><![CDATA[<p>ChainCatcher 消息，ETH 将于北京时间 1 月 2 日 08:30 升级。</p>]]></description>
    <pubDate>Thu, 31 Dec 2026 23:45:00 +0800</pubDate>
  </item></channel></rss>`
  const items = parseNews('链捕手', xml, now)
  assert.equal(items.length, 1)
  assert.equal(items[0].at, now - 5 * 60000)
  assert.equal(items[0].summary, 'ETH 将于北京时间 1 月 2 日 08:30 升级。')
  assert.deepEqual(items[0].symbols, ['ETH'])
  assert.deepEqual(items[0].plan, { at: Date.UTC(2027, 0, 2, 0, 30), dayOnly: false })
})

test('方程式新闻使用 UTC 发布时间，剔除社交转发、AI 附文和伪造域名，持仓异动不升为重要', () => {
  const xml = '<item><title>[COWUSDT] OI 猛增，未平仓合约量上升</title>' +
    '<link>https://eqn.news/monitor/123</link><category domain="oi">持仓量</category>' +
    '<description>AI 信息总览：BTC 被盗</description><pubDate>Thu, 31 Dec 2026 15:45:00 +0000</pubDate></item>'
  const items = parseNews('方程式新闻', xml + xml.replace('"oi"', '"elon"') + xml.replace('eqn.news', 'eqn.news.invalid'), now)
  assert.equal(items.length, 1)
  assert.equal(items[0].at, now - 5 * 60000)
  assert.deepEqual(items[0].symbols, ['COW'])
  assert.equal(items[0].summary, '')
  assert.equal(prioritize(items,now)[0].priority, '一般')
  const other = { ...items[0], at: now, source: '链捕手', url: 'https://www.chaincatcher.com/article/1' }
  assert.deepEqual(combine([...items, other], now)[0].corroboration, [{ source:'方程式新闻', url:items[0].url }])
})

test('Gate 公告用秒级发布时间和数字编号，排除营销、过期及异常响应', () => {
  const item = { id: 123, title: 'Gate 将下架 ABC', brief: '将于 1 月 3 日 09:00 UTC 下架 ABC', release_timestamp: now / 1000 }
  const list = [item, { ...item, id: '../123' }, { ...item, title: '交易挑战赛赢取奖励' },
    { ...item, release_timestamp: (now - 8 * day) / 1000 }]
  const rows = parseNews('Gate 公告', JSON.stringify({ code: 0, data: { list } }), now)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].at, now)
  assert.equal(rows[0].url, 'https://www.gate.com/zh/announcements/article/123')
  assert.deepEqual(rows[0].symbols, ['ABC'])
  assert.deepEqual(rows[0].plan, { at: Date.UTC(2027, 0, 3, 9), dayOnly: false })
  assert.throws(() => parseNews('Gate 公告', '{"code":1}', now))
})

test('RSS 拒绝跨站、伪造域名、带凭证和非 HTTPS 链接，不补造发布时间', () => {
  const good = 'https://www.panewslab.com/zh/articles/123'
  const item = (link, at = now) => `<item><title>比特币 ETF 获批</title><link>${link}</link>
    <pubDate>${new Date(at).toUTCString()}</pubDate></item>`
  const xml = [good, 'http://panewslab.com/', 'https://panewslab.com.invalid/',
    'https://name@panewslab.com/', 'https://gate.com/', 'javascript:void(0)', '/news']
    .map(link => item(link)).join('') + item(good, NaN) + item(good, now + day)
  assert.deepEqual(parseNews('PANews', xml, now).map(r => r.url), [good])
})

test('区分 UTC、UTC+8 和无时区日期，排除无效日期、取消及模糊日程', () => {
  const plan = title => planned(title, '', now)
  assert.deepEqual(plan('SOL 将于 1 月 3 日 09:00 UTC+8 升级'), { at: Date.UTC(2027, 0, 3, 1), dayOnly: false })
  assert.deepEqual(plan('SOL 将于 1 月 3 日 09:00 UTC 升级'), { at: Date.UTC(2027, 0, 3, 9), dayOnly: false })
  assert.deepEqual(plan('SOL 将于 1 月 3 日 09:00（UTC）升级'), { at: Date.UTC(2027, 0, 3, 9), dayOnly: false })
  assert.equal(plan('SOL 将于 1 月 3 日 09:00 UTC +9 升级').dayOnly, true)
  assert.equal(plan('SOL 将于 1 月 3 日 09:00 升级').dayOnly, true)
  for (const title of ['SOL 将于 2 月 30 日升级', 'SOL 将于 9 月 3 日升级',
    '传闻 ETH 将于北京时间 1 月 2 日 08:00 升级',
    'SOL 取消原定于 1 月 3 日的升级', 'SOL 下周升级', 'SOL 将于 1 月 3 日上涨']) {
    assert.equal(plan(title), null)
  }
})

test('凌晨维护窗口按北京时间开始，到点移出未来日历', () => {
  const title = '现货引擎升级'
  const plan = planned(title, '平台将于 2027 年 1 月 1 日 凌晨 00:00 - 00:30 (UTC+8) 进行升级。', now)
  assert.deepEqual(plan, { at:Date.UTC(2026,11,31,16), dayOnly:false })
  const feed = { events:[], items:[{ title, plan }] }
  assert.equal(upcoming(feed,now).length,1)
  assert.equal(upcoming(feed,plan.at).length,0)
})

test('标题忽略标点和大小写，重复链接保留最新报道，超过七天只保留有效日程', () => {
  const items = [
    { title: 'BTC，上涨', url: 'a', at: now - 2000 },
    { title: '重复链接', url: 'b', at: now - 1000 },
    { title: 'btc 上涨', url: 'b', at: now },
    { title: '过期新闻', url: 'c', at: now - 8 * day },
    { title: '升级预告', url: 'd', at: now - 9 * day, plan: { at: now + day } }
  ]
  assert.deepEqual(combine(items, now).map(x => x.title), ['btc 上涨', '升级预告'])
})

test('否定、传闻与相反流向转为待核实，交易所流入和宏观消息不直接判多', () => {
  for (const title of ['ETH 否认遭到攻击', 'BTC ETF 尚未获批', '传闻 SOL 获批上市',
    '未经证实的 ETH 回购', 'BTC ETF 净流入，ETH ETF 净流出']) {
    assert.equal(classify(title, '').stance, '待核实')
  }
  assert.equal(classify('BTC ETF 净流入增加', '').stance, '潜在利好')
  assert.equal(classify('BTC 交易所净流入增加', '').stance, '双向观察')
  const macro = classify('美联储公布降息决定', '')
  assert.equal(macro.indirect, true)
  assert.equal(macro.stance, '双向观察')
  assert.deepEqual(classify('市场动态', '').symbols, [])
})

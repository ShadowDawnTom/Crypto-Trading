import test from 'node:test'
import assert from 'node:assert/strict'
import { classify, combine, prioritize } from './news.mjs'

const now = Date.UTC(2026, 11, 26)
const hour = 3600000
const sites = { '链捕手': 'chaincatcher.com', PANews: 'panewslab.com', 'Gate 公告': 'gate.com' }
const item = (title, source = '链捕手', age = 0, summary = '') => ({
  title, summary, source, at: now - age * hour, url: 'https://' + sites[source] + '/' + encodeURIComponent(title),
  ...classify(title, summary)
})
const rank = (title, summary) => prioritize([item(title, '链捕手', 0, summary)], now)[0]

test('区分主网中断、局部安全事件、恢复进展及旧事汇总，不把评论当公告', () => {
  const halt = rank('某公链回应主网停块，正在排查原因')
  assert.equal(halt.priority, '重大')
  assert.equal(halt.category, '网络中断')
  assert.equal(halt.stance, '潜在压力')
  assert.equal(rank('主网停块后已恢复出块').category, '事件进展')
  assert.equal(rank('主网停块后已恢复出块').priority, '重要')
  assert.equal(rank('某项目遭攻击，损失约两万枚代币').priority, '重要')
  assert.equal(rank('某钱包遭入侵，紧急关闭服务器').priority, '重要')
  assert.equal(rank('市值 8 亿美元的代币遭攻击，损失 1 万美元').priority, '重要')
  assert.equal(rank('USDC 脱锚超过 5%').priority, '重大')
  assert.equal(rank('早报｜比特币上涨，多个项目遭攻击').priority, '一般')
  assert.equal(rank('分析师认为美联储可能降息').priority, '一般')
  assert.deepEqual(rank('PAX Gold 发布储备报告').symbols, ['PAXG'])
})

test('旧缓存可直接排序，时间分在请求时重算，输入和已有字段不变', () => {
  const old = Object.freeze(item('BTC 突破 10 万美元'))
  const risk = Object.freeze(item('ETH 跨链桥遭攻击，损失超 3000 万美元', 'PANews', 1))
  const items = Object.freeze([old, risk])
  const ranked = prioritize(items, now)
  assert.deepEqual(ranked.map(r => r.priority), ['重大', '一般'])
  assert.equal(ranked[0].url, risk.url)
  assert.equal(ranked[0].impact, risk.impact)
  assert.ok(ranked.every(r => r.score >= 0 && r.score <= 100 && r.reasons.length))
  assert.ok(prioritize(items, now + 72 * hour)[0].score < ranked[0].score)
})

test('精确标题跨源合并后再刷新仍保留出处和日程，同源转载不加分', () => {
  const a = item('BTC 现货 ETF 获批')
  const b = item('btc 现货ETF获批！', 'PANews', 1)
  b.plan = { at: now + 2 * hour }
  const merged = combine([a, b, { ...a, url: a.url + '2' }], now)
  assert.equal(merged.length, 1)
  assert.deepEqual(merged[0].plan, b.plan)
  const [out] = prioritize(combine([a, ...merged], now), now)
  assert.deepEqual(out.corroboration, [{ source: b.source, url: b.url }])
  assert.deepEqual(prioritize([a, a], now)[0].corroboration, [])
})

test('近似标题须足够接近，方向、数量、单位、币种或时间不一致时不作跨源佐证', () => {
  const title = '美国比特币现货 ETF 昨日累计净流入 1.2 亿美元，延续连续第四日净流入'
  const a = item(title)
  const b = item(title.replace('累计', '共计'), 'PANews', 1)
  assert.equal(combine([a, b], now).length, 1)
  for (const text of [title.replace('1.2', '12'), title.replace('亿', '万'), title.replace('净流入', '净流出'),
    title.replace('比特币', '以太坊'), '比特币现货 ETF 昨日持仓显著上升']) {
    const rows = prioritize([a, item(text, 'PANews')], now)
    assert.equal(rows.length, 2, text)
    assert.ok(rows.every(r => !r.corroboration.length))
  }
  assert.deepEqual(prioritize([a, item(title, 'PANews', 25)], now)[0].corroboration, [])
})

test('缓存中伪造域名、同源、自身链接和非订阅源不能作为其他来源', () => {
  const a = item('ETH 现货 ETF 获批')
  a.corroboration = [
    { source: '链捕手', url: 'https://chaincatcher.com/other' },
    { source: 'PANews', url: 'https://panewslab.com.invalid/' },
    { source: 'PANews', url: a.url },
    { source: 'Gate 公告', url: 'https://user@gate.com/abc' },
    { source: '其他', url: 'https://gate.com/abc' }
  ]
  assert.deepEqual(prioritize([a], now)[0].corroboration, [])
})

test('解锁规模参考流通占比和美元价值，宏观、交易渠道、ETF 与单纯转账分开处理', () => {
  const small = rank('SOL 解锁 1 亿枚代币', '占流通量的 0.5%')
  assert.equal(small.priority, '一般')
  assert.equal(rank('SOL 解锁 1 亿枚代币', '占流通量的 5.2%').priority, '重大')
  assert.equal(rank('SOL 将于下周解锁价值 2 亿美元的代币').priority, '重要')
  assert.equal(rank('美联储宣布维持利率不变').priority, '重大')
  assert.equal(rank('美国 SEC 批准 ETH 现货 ETF').priority, '重大')
  assert.equal(rank('Gate 将于下周下架 ABC').priority, '重要')
  assert.ok(rank('BTC ETF 净流出 1 亿美元').score > rank('BTC ETF 净流出 500 万美元').score)
  for (const text of ['巨鲸向交易所转入 20 亿美元 BTC', '传闻美国 SEC 批准 BTC ETF',
    'ETH 否认被盗', 'BTC ETF 获批活动瓜分奖励']) assert.equal(rank(text).priority, '一般')
})

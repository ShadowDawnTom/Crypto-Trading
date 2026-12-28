import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'

const day = 86400000
const from = Date.UTC(2024, 11, 20), to = Date.UTC(2026, 11, 26)
const source = 'Bitcoin Magazine'
const url = 'https://bitcoinmagazine.com/wp-json/wp/v2/posts'

// 只识别方向较明确的英文标题。疑问、预测、否定或同现相反线索的标题都留在中性组。
const unsure = /\?|\b(?:may|might|could|would|will|should|if|no|not|never|without|deny|denies|denied|rumors?|plans?|planning|predicts?|forecasts?|targets?|expects?|expected|potential|risks?|fears?|seeks?|aims?|considers?|poised)\b|n['’]t\b/i
const positive = /\b(?:inflows?|surges?|surged|soars?|soared|rall(?:y|ies|ied)|rebounds?|rebounded|climbs?|climbed|jumps?|jumped|rises?|rose|gains?|gained|all[- ]time highs?|record highs?|breaks? above|reclaims?|tops? \$|buys|bought|acquires|acquired|purchases|purchased|adds? .{0,25}(?:btc|bitcoin)|approves?|approved|rate cuts?|cuts rates)\b/i
const negative = /\b(?:outflows?|plunges?|plunged|slides?|slid|declines?|declined|drops?|dropped|falls?|fell|tumbles?|tumbled|crash(?:es|ed)?|slumps?|slumped|sinks?|sank|record lows?|breaks? below|sell[- ]offs?|sells|sold|liquidations?|liquidated|hack(?:s|ed)?|stolen|theft|breach(?:es|ed)?|bankrupt(?:cy)?|insolven(?:t|cy)|bans?|banned|rejects?|rejected|rate hikes?|raises rates)\b/i

/** 将 WordPress 的标题按固定词表分成 1、-1、0。词表不使用后续行情或回测表现。 */
export function tone(title) {
  const text = title.replace(/<[^>]*>/g, ' ').replace(/&#(?:8217|39);/g, "'")
    .replace(/&#(?:8211|8212);/g, '-').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ')
  if (unsure.test(text)) return 0
  return Number(positive.test(text)) - Number(negative.test(text))
}

// date_gmt 和 modified_gmt 是不带时区后缀的 UTC 时间，不得用服务器本地时区解析。
function utc(value) {
  const t = Date.parse(value + 'Z')
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 19) !== value) throw Error('标题时间异常')
  return t
}

/**
 * 汇总 [from,to) 发布的文章。仅有当前版本，跨日修订必须推迟到最后修改日，
 * 超过截止日则排除。每天的统计要等下一个 UTC 零点才能参与信号。
 */
export function aggregate(posts) {
  const days = Array.from({ length: (to - from) / day }, (_, i) =>
    ({ t: from + i * day, total: 0, up: 0, down: 0, upUrl: null, downUrl: null }))
  const seen = new Set()
  let published = 0, moved = 0, excluded = 0
  for (const { id, date_gmt, modified_gmt, title, link } of posts) {
    if (!Number.isSafeInteger(id) || seen.has(id)) throw Error('文章编号异常或重复 ' + id)
    seen.add(id)
    const date = utc(date_gmt)
    if (date < from || date >= to) continue
    published++
    const available = Math.max(date, utc(modified_gmt))
    if (available >= to) { excluded++; continue }
    const index = Math.floor((available - from) / day)
    if (index > Math.floor((date - from) / day)) moved++
    if (!title?.rendered?.trim() || !/^https:\/\/(?:www\.)?bitcoinmagazine\.com\//i.test(link)) {
      throw Error('缺少有效标题或原文链接 ' + id)
    }
    const d = days[index]
    const sign = tone(title.rendered)
    d.total++
    if (sign > 0) { d.up++; d.upUrl ??= link }
    if (sign < 0) { d.down++; d.downUrl ??= link }
  }
  return { source, url, from, to, published, moved, excluded, days }
}

/** 请求每页最多 100 篇，按固定 ID 排序。站点可能按当地时间筛选，前后各多取一天再用 UTC 筛选。 */
async function pageOf(page) {
  const params = new URLSearchParams({ per_page: 100, page, orderby: 'id', order: 'asc',
    after: new Date(from - day).toISOString().slice(0, 19), before: new Date(to + day).toISOString().slice(0, 19),
    _fields: 'id,date_gmt,modified_gmt,title,link' })
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url + '?' + params, { signal: AbortSignal.timeout(18000) })
      if (!res.ok) throw Error('HTTP ' + res.status)
      return { rows: await res.json(), total: Number(res.headers.get('x-wp-total')) }
    } catch (error) {
      if (i === 2) throw Error('新闻第 ' + page + ' 页获取失败 ' + (error.cause?.code || error.message))
      await wait(2000 * (i + 1))
    }
  }
}

/** 逐页低频读取，缺页、重复、总数漂移均停止。只落盘完整日汇总，禁止覆盖已有样本。 */
async function collect() {
  const posts = []
  let expected
  for (let page = 1; ; page++) {
    const { rows, total } = await pageOf(page)
    expected ??= total
    if (!Number.isSafeInteger(total) || total <= 0 || total !== expected ||
        !Array.isArray(rows) || rows.length !== Math.min(100, total - posts.length)) throw Error('新闻分页失配 ' + page)
    posts.push(...rows)
    console.log('已核对分页', posts.length, '/', total)
    if (posts.length === total) break
    await wait(500)
  }
  const result = aggregate(posts)
  if (!result.published || result.published === result.excluded) throw Error('没有可用的样本内文章')
  const file = new URL('./spot-headlines.json', import.meta.url)
  const text = JSON.stringify(result) + '\n'
  await writeFile(file, text, { encoding: 'utf8', flag: 'wx' })
  if (JSON.stringify(JSON.parse(await readFile(file, 'utf8'))) + '\n' !== text) throw Error('新闻复读失败')
  console.log('已汇总', result.published, '跨日修订', result.moved, '截止后排除', result.excluded)
}

if (import.meta.main) await collect()

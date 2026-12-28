import { tone } from './spot-headlines.mjs'
import { meetings } from './spot-turns.mjs'

const day = 86400000
const midnight = t => Math.floor(t / day) * day
const wp = 'https://bitcoinmagazine.com/wp-json/wp/v2/posts'
const rss = 'https://www.federalreserve.gov/feeds/press_monetary.xml'

async function request(fetcher, url) {
  const res = await fetcher(url, { signal: AbortSignal.timeout(12000), redirect: 'error' })
  if (!res.ok) throw Error('HTTP ' + res.status)
  return res
}

// 两个时间字段都是无时区后缀的 GMT 字符串，解析失败时不能默认为今天。
function utc(value) {
  const t = Date.parse(value + 'Z')
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 19) !== value) throw Error('标题时间异常')
  return t
}

/** 发布和修改分两路查询，兼顾预排发布和旧文章更新。站点可能按当地日期筛选，前推一天再按 UTC 过滤。 */
async function recentPosts(fetcher, key, from) {
  const rows = new Map()
  let expected
  for (let page = 1; page <= 10; page++) {
    const params = new URLSearchParams({ [key]: new Date(from - day).toISOString().slice(0, 19),
      per_page: 100, page, status: 'publish', orderby: 'id', _fields: 'id,date_gmt,modified_gmt,title' })
    const res = await request(fetcher, wp + '?' + params)
    const total = res.headers.get('x-wp-total')
    const posts = await res.json()
    expected ??= Number(total)
    if (!total || !Number.isSafeInteger(expected) || expected !== Number(total) || !Array.isArray(posts) ||
        posts.length !== Math.min(100, expected - rows.size)) throw Error('新闻分页不完整')
    for (const p of posts) {
      if (!Number.isSafeInteger(p.id) || rows.has(p.id) || !p.title?.rendered?.trim()) throw Error('标题重复或缺失')
      rows.set(p.id, { at: Math.max(utc(p.date_gmt), utc(p.modified_gmt)), title: p.title.rendered })
    }
    if (rows.size === expected) return rows
  }
  throw Error('新闻分页超出范围')
}

/** 五天含当前未结束的 UTC 日。两路中同一文章仅保留最新版本，抓取时刻以后的版本不回填。 */
async function headlines(now, fetcher) {
  const from = midnight(now) - 4 * day
  const days = Array.from({ length: 5 }, (_, i) => ({ t: from + i * day, total: 0, up: 0, down: 0 }))
  const [posts, edits] = await Promise.all(['after', 'modified_after'].map(key => recentPosts(fetcher, key, from)))
  for (const [id, p] of edits) {
    if (!posts.has(id) || p.at >= posts.get(id).at) posts.set(id, p)
  }
  for (const { at, title } of posts.values()) {
    if (at < from || at > now) continue
    const row = days[(midnight(at) - from) / day]
    row.total++
    const sign = tone(title)
    if (sign > 0) row.up++
    if (sign < 0) row.down++
  }
  return days
}

// 只读正式声明中委员会的集体决定，避免把异议委员的主张当成已实施的利率变动。
function decision(html) {
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&(?:nbsp|#8239|#160);/g, ' ').replace(/\s+/g, ' ')
  const clause = text.match(/the committee decided to (maintain|raise|lower) the target range for the federal funds rate (.{1,90})/i)
  if (!clause) throw Error('无法识别正式决议')
  if (clause[1].toLowerCase() === 'maintain' && /^at \d/i.test(clause[2])) return 0
  const amount = clause[2].match(/^by (1\/4|1\/2|3\/4|1|0\.25|0\.50?|0\.75) percentage points? to /i)?.[1]
  if (!amount || /^maintain$/i.test(clause[1])) throw Error('无法核实调息幅度')
  const [n, d = 1] = amount.split('/').map(Number)
  return (/^raise$/i.test(clause[1]) ? 100 : -100) * n / d
}

/** RSS 只采纳已经发布的声明。已核实历史复用原值，新增声明回到官网原文核对。 */
async function latestFed(now, fetcher) {
  const xml = await (await request(fetcher, rss)).text()
  const next = midnight(now) + day
  let last
  for (const [item] of xml.matchAll(/<item>[\s\S]*?<\/item>/gi)) {
    const plain = item.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    if (!/<title>\s*Federal Reserve issues FOMC statement\s*<\/title>/i.test(plain)) continue
    const url = plain.match(/<link>\s*(https:\/\/www\.federalreserve\.gov\/newsevents\/pressreleases\/monetary\d{8}[a-z]\.htm)\s*<\/link>/i)?.[1]
    const time = plain.match(/<pubDate>\s*([^<]+GMT)\s*<\/pubDate>/i)?.[1]
    const published = Date.parse(time)
    if (!Number.isFinite(published) || !url?.includes(new Date(published).toISOString().slice(0, 10).replaceAll('-', ''))) {
      throw Error('正式声明日期或地址异常')
    }
    if (published <= now && (!last || published > last.published)) last = { published, url }
  }
  if (!last || !xml.includes('</rss>')) throw Error('未能核实已发布的正式声明')
  const at = midnight(last.published) + day
  if (meetings.some(m => m.at > at && m.at <= midnight(now))) throw Error('联储订阅源落后于已核实决议')
  // 对齐历史规则，以明日开盘为决策时点，恰满 30 日已失效。
  if (next - at >= 30 * day) return null
  const known = meetings.find(m => m.url === last.url && m.at === at)
  const bp = known?.bp ?? decision(await (await request(fetcher, last.url)).text())
  return { at, bp, url: last.url }
}

/**
 * 截止 now 毫秒的观察快照，供下一 UTC 零点决策。fetcher 可注入离线响应。
 * 任一来源不可验证时 ok 为 false，调用方不能把这份快照冻结成中性新闻。
 */
export async function getLiveEvents(now = Date.now(), fetcher = fetch) {
  const [news, fed] = await Promise.allSettled([headlines(now, fetcher), latestFed(now, fetcher)])
  const errors = []
  if (news.status === 'rejected') errors.push('Bitcoin Magazine ' + news.reason.message)
  if (fed.status === 'rejected') errors.push('美联储 ' + fed.reason.message)
  return { at: now, days: news.value ?? [], fed: fed.value ?? null, ok: !errors.length, error: errors.join(' · ') || null }
}

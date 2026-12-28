import { hour } from './assets.mjs'
import { escape, tabs, icon, info } from './ui.mjs'

const clock = ms => new Date(ms + 8 * hour).toISOString().slice(0,16).replace('T',' ')
const kind = r => r.kind || (r.dayOnly ? '官方暂定' : '官方日程')
const tone = s => ({ '潜在利好':'positive', '潜在压力':'negative', '待核实':'gold', '第三方预估':'gold', '媒体预告':'blue', '重大':'gold', '重要':'blue' })[s] || ''
const when = r => r.dayOnly ? clock(r.at).slice(0,10) + ' · ' + (r.zone || '美东') + '日期' : clock(r.at)
const text = s => escape(s || '')
const pill = s => `<span class="pill ${tone(s)}">${text(s)}</span>`
const levels = ['重大','重要','一般']
const day = 24 * hour
const score = r => levels.includes(r.priority) && Number.isFinite(r.score) && r.score >= 0 && r.score <= 100 ? r.score : -1
const sources = new Map([
  ['链捕手','chaincatcher.com'], ['Gate 公告','gate.com'], ['PANews','panewslab.com'], ['方程式新闻','eqn.news'],
  ['美联储','federalreserve.gov'], ['美国劳工统计局','bls.gov'], ['以太坊基金会','pq.ethereum.org'],
  ['Tokenomist','tokenomist.ai'], ['哥伦比亚大学','engineering.columbia.edu'],
  ['CfC St. Moritz','cfc-stmoritz.com'], ['CoinDesk','consensus-hongkong.coindesk.com'],
  ['Adopting Bitcoin','za27.adoptingbitcoin.org']
])

// 缓存和同题报道都要核对来源与域名，未经验证的地址只显示来源名称。
function link(r, original = false) {
  const domain = sources.get(r.source)
  const name = text(r.source)
  if (!domain || typeof r.url !== 'string') return name
  let url
  try { url = new URL(r.url) } catch { return name }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      ![domain, 'www.' + domain].includes(url.hostname)) return name
  return `<a href="${text(url.href)}" target="_blank" rel="noopener noreferrer">${name}${original ? ' · 原文' : ''} ↗</a>`
}

// 相对时间只用于已经发布的快讯。超过一天时仍保留绝对时间，避免将旧消息当作刚发生。
function age(ms) {
  if (ms >= day) return `${Math.floor(ms / day)} 天前`
  if (ms >= hour) return `${Math.floor(ms / hour)} 小时前`
  return ms >= 60000 ? `${Math.floor(ms / 60000)} 分钟前` : '刚刚'
}

/** 展示服务端的原始评分理由。旧缓存缺分时不推测评级，多家转述也不能当成事实确认。 */
function evidence(r) {
  if (score(r) < 0) return ''
  const reasons = Array.isArray(r.reasons) ? r.reasons.filter(s => typeof s === 'string' && s.trim()) : []
  const refs = Array.isArray(r.corroboration) ? r.corroboration.filter(c => c?.source && c.source !== r.source) : []
  return `<details><summary>评分依据 · ${text(reasons[0] || '查看分级规则')}${refs.length ? ' · 同题报道 ' + refs.length + ' 条' : ''}</summary>
    ${reasons.length > 1 ? `<p>${reasons.slice(1).map(text).join(' · ')}</p>` : ''}
    ${refs.length ? `<p>同题报道　${refs.map(c => link(c)).join('　')}　可能引用同一消息源。</p>` : ''}
    <p>重大 ≥ 80 分，重要 50–79 分，一般 &lt; 50 分。分数只表示阅读优先级。</p></details>`
}

/** 官方与第三方日历按事件时间合并，未给出具体钟点的日程保留到当地日末。 */
export function upcoming(feed, now) {
  const plans = feed.items.filter(r => r.plan).map(r => ({
    ...r, ...r.plan, kind:r.source === 'Gate 公告' ? '平台公告' : '媒体预告', zone:'原文',
    title:r.title.replace(/将于(?:一周|七天|7\s*天)后/g, '计划')
  }))
  const dates = [...(feed.events || []), ...plans].filter(r => {
    if (!r.dayOnly) return r.at > now
    const zone = r.zone === 'UTC' ? 'UTC' : r.zone ? 'Asia/Shanghai' : 'America/New_York'
    const today = new Date(now).toLocaleDateString('sv-SE', { timeZone:zone })
    return clock(r.at).slice(0,10) >= today
  })
  return dates.sort((a,b) => a.at - b.at)
}

function entry(r, future, now) {
  const signals = (r.symbols || []).map(s => `<b>${text(s)}</b>`).join('')
  const rating = score(r) < 0 ? pill('未评级') : `<span class="pill ${tone(r.priority)}">${text(r.priority)} · ${r.score} 分</span>`
  return `<article class="story">
    <div class="story-meta">${future ? '' : rating}<time>${future ? '' : age(now - r.at) + ' · '}${text(when(r))}</time>${pill(future ? kind(r) : r.stance)}
      <span>${text(r.category)}</span>${link(r,!future)}</div>
    <h3>${text(r.title)}</h3>
    ${r.summary && r.summary !== r.title ? `<p>${text(r.summary)}</p>` : ''}
    <div class="impact"><span>${signals ? (r.indirect || future ? '关注 ' : '涉及 ') + signals : future ? '关注市场整体' : '影响范围待核实'}</span>${text(r.impact)}</div>
    ${future ? '' : evidence(r)}
  </article>`
}

/** 重要优先将近一天和此前六天分开排序。最新动态只按发布时间排序，日历保留事件时间。 */
export function bulletin(feed, state, now = Date.now()) {
  const mode = state.newsMode || 'important'
  const future = mode === 'future'
  const important = mode === 'important'
  const calendar = upcoming(feed, now)
  const latest = feed.items.filter(r => Number.isFinite(r.at) && r.at >= now - 7 * day && r.at <= now)
    .sort((a,b) => b.at - a.at)
  const recent = r => now - r.at < day
  const filters = future ? [...new Set(calendar.map(kind))] : important ? levels : ['潜在利好','潜在压力','双向观察','待核实']
  const topic = filters.includes(state.topic) ? state.topic : '全部'
  const limit = Number.isSafeInteger(state.limit) && state.limit > 0 ? state.limit : 20
  const pool = future ? calendar : latest
  const list = pool.filter(r => topic === '全部' || (future ? kind(r) : important ? r.priority : r.stance) === topic)
  if (important) list.sort((a,b) => Number(recent(b)) - Number(recent(a)) || score(b) - score(a) || b.at - a.at)
  const fresh = list.filter(recent).length
  const lead = future ? '按预计发生时间排列。日期、解锁数量与项目计划可能调整，请以最新公告为准。' :
    important ? `近 24 小时 ${fresh} 条 · 近 7 天 ${list.length} 条。近 24 小时优先，各时段按事件影响、时效和同题报道评分排序。` :
      '按发布时间从新到旧排列。影响标签由关键词推测，可能误判。'
  const side = (future ? latest : calendar).slice(0,5)
  const subscriptions = feed.sources || []
  const old = !subscriptions.some(s => s.ok) || !feed.updated || now - feed.updated > 15 * 60 * 1000
  const today = latest.filter(recent)
  const count = level=>today.filter(r=>r.priority===level).length
  const summary = important ? `<div class="news-brief"><b>24 小时</b>
    ${pill('重大')} ${count('重大')} 条　${pill('重要')} ${count('重要')} 条
    <small>最新快讯 ${latest.length?age(now-latest[0].at):'暂无'} · ${old?'缓存':subscriptions.filter(s=>s.ok).length+'/'+subscriptions.length+' 个来源在线'}</small></div>` : ''
  return `<div class="page-head"><h1>市场新闻${info('news')}</h1>
    ${tabs('news-mode',[['important','重要优先'],['latest','最新动态'],['future','未来日历']],mode,'segment')}</div>
    <div class="news-layout">
      <section class="panel">
        ${summary}
        <div class="news-filter">${tabs('topic',['全部',...filters].map(v=>[text(v),text(v)]),text(topic),'group-tabs')}</div>
        <div class="news-lead">${lead} 时间默认使用北京时间。</div>
        ${!future && old ? '<div class="news-lead warn">来源暂未更新，以下为历史缓存。</div>' : ''}
        ${list.slice(0,limit).map((r,i) => (important && i === fresh ? '<div class="news-lead warn">以下消息均已发布至少 24 小时，请留意后续进展。</div>' : '') +
          entry(r,future,now)).join('') || `<div class="empty">当前筛选条件下暂无消息${topic !== '全部' ? '　<button class="btn" data-topic="全部">查看全部</button>' : ''}</div>`}
        ${list.length > limit ? `<button class="more-news" data-load>加载更多 · 还剩 ${list.length-limit} 条 ${icon('down',14)}</button>` : ''}
      </section>
      <aside>
        <section class="panel"><div class="panel-head"><h2>${future ? '最新动态' : '即将发生'}</h2>
          <button data-news-mode="${future?'latest':'future'}">查看全部 ${icon('arrow',15)}</button></div>
          ${side.map(r => `<div class="event"><small>${text(when(r))} · ${text(future ? r.source : kind(r))}</small>
            <strong>${text(r.title)}</strong><div>${text((r.symbols || []).join(' · '))}　${link(r)}</div></div>`).join('') || `<div class="empty">${future ? '暂无快讯' : '暂无日程'}</div>`}
        </section>
        <section class="panel sources"><div class="panel-head"><h2>订阅状态</h2><small>约每 3 分钟采集</small></div>
          ${subscriptions.map(s=>`<p>${text(s.name)} <span class="${s.ok && !old ? 'up' : 'warn'}">${s.ok && !old ? '已同步' : '暂不可用'}</span></p>`).join('')}
          <small>上次尝试　${feed.updated ? clock(feed.updated) : '等待同步'}</small>
        </section>
      </aside>
    </div>`
}

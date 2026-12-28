import { assets, hour } from './assets.mjs'
import { joinReports, rankReports, outage } from './news-priority.mjs'

const day = 24 * hour
const feeds = [
  { source: '链捕手', url: 'https://www.chaincatcher.com/rss/clist', domain: 'chaincatcher.com' },
  { source: 'Gate 公告', url: 'https://api.gateio.ws/api/v4/ann/list_article', domain: 'gate.com' },
  { source: 'PANews', url: 'https://www.panewslab.com/rss.xml?lang=zh&type=NEWS', domain: 'panewslab.com' },
  { source: '方程式新闻', url: 'https://api.eqn.news/public/rss?ch=all&lang=zh', domain: 'eqn.news' }
]
const names = [
  ...assets.map(a => [a.symbol, a.name]), ['BTC','比特币'], ['ETH','以太坊'], ['ETH','以太币'],
  ['SOL','索拉纳'], ['DOGE','狗狗币'], ['XRP','瑞波币'], ['BNB','币安币'], ['ZEC','大零币'], ['PAXG','PAX Gold'],
  ['USDT','Tether'], ['USDC','Circle'], ['TRX','波场'], ['AVAX','Avalanche'], ['TON','Toncoin'],
  ['WLFI','World Liberty Financial'], ['OP','Optimism'], ['APT','Aptos'], ['DOT','Polkadot'],
  ['NVDAx','英伟达'], ['MSTRx','Strategy 公司'], ['ZKL','zkLink'], ['SOMI','Somnia']
].map(([s,name]) => [s,new RegExp('(?<![A-Za-z0-9])' + s + '(?![A-Za-z0-9])'),name])
const clean = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1')
  .replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|quot|lt|gt|#39);/g, m => ({
    '&nbsp;':' ', '&amp;':'&', '&quot;':'"', '&lt;':'<', '&gt;':'>', '&#39;':"'"
  })[m]).replace(/\s+/g,' ').trim()

// 标题定性只是一条可解释的规则，出现否定、传闻和互相冲突的资金方向时降为待核实。
const themes = [
  [/恢复出块|恢复提[币现]|恢复运行|恢复正常|已修复|已追回|已恢复锚定/, '事件进展', '双向观察', '风险可能有所缓解，请核实受影响的网络和实际恢复范围。'],
  [outage, '网络中断', '潜在压力', '链上确认和充提可能延迟，请核对官方状态及是否已恢复出块。'],
  [/解锁|代币释放|增发/, '供应', '潜在压力', '新增流通可能带来卖压。若接收方继续持有，实际影响会较小。'],
  [/停运|关闭网络|停止运营|下架|下线|移除交易|终止交易/, '交易与运营', '潜在压力', '交易或退出渠道可能减少，要核对涉及的网络、交易对和截止日。'],
  [/被盗|漏洞|攻击|被黑|遭窃|资金损失|脱锚/, '安全', '潜在压力', '若风险尚未隔离，相关资产的流动性和信心可能承压。留意项目方确认与修复范围。'],
  [/净流入|增持|回购|销毁/, '资金与供应', '潜在利好', '若资金持续流入或流通供应确实减少，可能支撑价格。一次性操作的影响可能很短。'],
  [/净流出|大额抛售|减持|清仓|抛售/, '资金与供应', '潜在压力', '若卖出或赎回持续，需求可能转弱。单一账户的操作不能代表整个市场。'],
  [/降息|加息|美联储|非农|通胀|CPI|PCE|美债|美元指数|FOMC|央行/, '宏观', '双向观察', '政策比预期宽松可能有利于风险资产，偏紧则可能承压。需比较实际数据与预期。'],
  [/获批|通过审批|正式批准|批准上市|放行/, '政策', '潜在利好', '若新增合规渠道带来实际需求，相关资产可能受益。审批范围与生效时间仍需核实。'],
  [/监管|证监会|法案|法院|诉讼|SEC\b|禁令|牌照|立法/, '政策', '双向观察', '合规路径明确可能改善预期，限制扩大则可能压缩可用渠道。提案与生效规则应分开看。'],
  [/主网|升级|硬分叉|迁移|测试网|扩容/, '网络升级', '双向观察', '升级顺利且使用量增加可能利好生态，兼容故障或延期则可能带来波动。'],
  [/上线|上架|开放交易|新增交易|首发/, '交易与运营', '双向观察', '新增现货市场可能改善流动性。衍生品上线也会增加对冲渠道，方向并不确定。'],
  [/ETF|巨鲸|转入|转出|链上|清算|爆仓|持仓|多头|空头|杠杆|恐慌/, '资金与持仓', '双向观察', '需结合净流向与成交量判断。转账不等于成交，杠杆变化可能放大双向波动。'],
  [/融资|合作|集成|采用|收购/, '生态进展', '潜在利好', '若合作或融资落地并转化为真实使用，生态可能受益。项目增长未必传导至币价。']
]

/** 从标题、导语抽取涉及资产。宏观消息只标注观察对象，无法建立联系时不硬配币种。 */
export function classify(title, summary) {
  const text = title + ' ' + summary
  const rule = themes.find(([re]) => re.test(title))
  let [,category,stance,impact] = rule || [null, '市场动态', '双向观察', '暂时没有明确的方向信号，需看后续公告与实际成交。']
  if (/净流入|净流出/.test(title) && /交易所|Binance|币安|OKX|Coinbase/.test(title) && !/ETF/.test(title)) {
    stance = '双向观察'
    impact = '交易所净流入可能是待售代币，也可能是备用资金。需核对资产类型及实际成交。'
  }
  if (/否认|不实|辟谣|传闻|未经证实|未获|并未|尚未|未能|澄清|或将|取消|未发生|无商业合作|未合作|被否决|暂停|并无/.test(title) ||
    (/净流入/.test(title) && /净流出/.test(title))) {
    stance = '待核实'
    impact = '报道包含不确定或相反信息。应等待原始公告或分项数据，暂不作方向判断。'
  }
  const direct = new Set(names.filter(([,code,name]) => code.test(text) ||
    (name.length > 3 && !['Aero','Aave'].includes(name) ? text.toLowerCase().includes(name.toLowerCase()) :
      new RegExp('(?<![a-zA-Z])' + name + '(?![a-zA-Z])','i').test(text))).map(([s]) => s))
  const unlock = title.match(/(?:RootData[：:]|^)\s*([A-Z0-9]{1,10})\s*将于/)
  if (unlock) direct.add(unlock[1])
  const change = title.match(/(?:下线|下架|上线|上架|移除)\s*([A-Z][A-Z0-9]{1,10})\b/)
  if (change) direct.add(change[1])
  if (direct.size > 1 && !/USDT|泰达|Tether/.test(title)) direct.delete('USDT')
  const indirect = !direct.size && ['宏观','政策'].includes(category)
  const symbols = indirect ? ['BTC','ETH'] : [...direct].slice(0,6)
  return { category, stance, impact, symbols, indirect }
}

/**
 * 只提取与具体动作相邻的明确日期。跨年只有在短期内才补年份，时间缺时区就保留日期。
 * 返回媒体预告，禁止把相对时间、价格预测或新闻发布日期当成未来日程。
 */
export function planned(title, summary, published) {
  if (!/解锁|升级|停运|开放交易|上线|迁移|上架|下架|下线|激活|硬分叉|关闭|停止运营|启动主网|开启交易/.test(title) ||
      /取消|辟谣|谣言|否认|原定|未确定|传闻|未经证实|尚未确认|或将/.test(title)) return null
  const pieces = [summary,title]
  for (const text of pieces) {
    // 维护窗口以开始时间为准。漏掉“凌晨”会把已经结束的维护当成全天待办。
    const re = /(?:将于|计划于|定于|于|将在|北京时间)\s*(北京时间\s*)?(?:(20\d\d)\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*(?:凌晨|上午|早上)?\s*(\d{1,2})\s*(?:时|[:：])\s*(\d{2})?\s*(UTC)?)?([^。；，\n]{0,40})/gi
    for (const m of text.matchAll(re)) {
      const [,zone,year,mo,d,h,min,utc,action] = m
      if (!/解锁|升级|停运|交易|上线|迁移|上架|下架|下线|激活|硬分叉|关闭|停止运营|启动主网/.test(action)) continue
      const beijing = !!zone || m[0].startsWith('北京时间') || /UTC\s*\+0?8\b/i.test(m[0])
      const universal = !beijing && ((utc && !/^\s*[+-]/.test(action)) || /^[（(]\s*UTC\s*[）)]/i.test(action))
      const dayOnly = h === undefined || (!beijing && !universal)
      if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31 || +h > 23 || +min > 59) continue
      const y = +year || new Date(published + 8 * hour).getUTCFullYear()
      const build = n => Date.UTC(n, +mo-1, +d, dayOnly ? 12 : +h, dayOnly ? 0 : +(min || 0)) - (universal ? 0 : 8 * hour)
      let at = build(y)
      if (!year && at < published - day) at = build(y + 1)
      if (new Date(at + (universal ? 0 : 8 * hour)).getUTCDate() !== +d || at < published - day ||
          at - published > (year ? 365 : 90) * day) continue
      return { at, dayOnly }
    }
  }
  return null
}

// 只接受订阅源自己的 HTTPS 原文链接，页面不会显示或执行 RSS 的 HTML。
function record(feed, title, body, url, at, now) {
  const name = clean(title).slice(0,155)
  const lead = clean(body).replace(/^(?:ChainCatcher 消息|PANews[^，]{0,22}消息)[，,]\s*/i,'').slice(0,350)
  if (!Number.isFinite(at) || at > now + 60000 || now - at > 7 * day || !/[\u4e00-\u9fff]/.test(name) ||
      /瓜分|晒单|抽奖|挑战赛|争霸赛|打卡|红包|赢取|周末福利|抽卡|返佣|邀请好友|广告|年度账单/.test(name)) return null
  let link
  try { link = new URL(clean(url)) } catch { return null }
  if (link.protocol !== 'https:' || ![feed.domain, 'www.' + feed.domain].includes(link.hostname) || link.username || link.password) return null
  const tags = classify(name,lead.slice(0,160))
  // 异动标题中交易对连写，只从明确的合约或现货代码取币种，避免把 OI 当币名。
  if (feed.domain === 'eqn.news') {
    const pair = name.match(/(?:监测[：:]\s*|\[)([A-Z0-9]{1,18})USDT(?:\]|\s)/)
    if (pair) tags.symbols = [pair[1]]
  }
  if (feed.domain !== 'gate.com' && (tags.indirect || !tags.symbols.length) && !/加密|比特币|以太|区块链|稳定币|代币|链上|币安|数字资产|交易所|Web3|DeFi|钱包|美联储|非农|通胀|数字货币|ETF|主网|虚拟资产|NFT|永续|公链|美元指数|矿工|美债|FOMC|CPI|PCE|加息|降息/.test(name + lead.slice(0,100))) return null
  const summary = lead.length > 94 ? lead.slice(0,94) + '…' : lead
  return { title:name, summary, url:link.href, source:feed.source, at, ...tags, plan: planned(name,lead,at) }
}

/** 仅识别配置过的 RSS 项和公告列表。结构改变时保留旧数据，不用抓取时间替代发布时间。 */
export function parseNews(source, text, now = Date.now()) {
  const feed = feeds.find(f => f.source === source)
  const rows = []
  if (feed.domain === 'gate.com') {
    const json = JSON.parse(text)
    if (json.code !== 0 || !Array.isArray(json.data?.list)) throw Error('公告响应异常')
    for (const r of json.data.list) {
      if (!/^\d+$/.test(r.id)) continue
      rows.push(record(feed,r.title,r.brief,'https://www.gate.com/zh/announcements/article/' + r.id, Number(r.release_timestamp) * 1000,now))
    }
  } else {
    for (const piece of text.split(/<item(?:\s[^>]*)?>/i).slice(1,801)) {
      const item = piece.split('</item>')[0]
      const get = key => item.match(new RegExp('<' + key + '>([\\s\\S]*?)</' + key + '>', 'i'))?.[1]
      const eqn = feed.domain === 'eqn.news'
      // 全频道含个人社交动态，正文会重复标题并追加 AI 扩写。只采纳指定频道的原始标题。
      if (eqn && !/<category\s+domain="(?:main|tradfi|binance|korea|pricechange|oi|major|tier2|tier3|alpha|hl|tfmoves)"/i.test(item)) continue
      rows.push(record(feed,get('title'),eqn ? '' : get('description'),get('link'),Date.parse(clean(get('pubDate'))),now))
    }
  }
  return rows.filter(Boolean)
}

/** 以发布时间降序去重，同一标题只保留一份。已提取的未来日程单独留到事件结束。 */
export function combine(items, now) {
  const kept = items.filter(r => r.at >= now - 7 * day || r.plan?.at > now - day)
  return joinReports(kept, feeds).filter((r, i) => i < 350 || r.plan?.at > now - day)
}

/** 返回按重要程度排序的快讯副本。旧缓存可能没有跨源记录，时间分数按请求时刻重新计算。 */
export function prioritize(items, now = Date.now()) {
  // 已缓存的旧分类也要修正，保留原文时间、关联资产与公告日期。
  const reports = joinReports(items, feeds).map(r=>{
    if (!outage.test(r.title) && !/恢复出块|恢复提[币现]|已修复|已追回|已恢复锚定/.test(r.title)) return r
    const { category,stance,impact } = classify(r.title,r.summary || '')
    return { ...r,category,stance,impact }
  })
  return rankReports(reports, now)
}

/** 各公开来源独立抓取，超时或格式变动只影响对应来源。对失败来源保留上次成功时间。 */
export async function collectNews(previous = {}) {
  const now = Date.now()
  const items = []
  const sources = await Promise.all(feeds.map(async f => {
    try {
      const gate = f.domain === 'gate.com'
      const res = await fetch(f.url, {
        signal:AbortSignal.timeout(12000), headers:gate ? {'Content-Type':'application/json'} : {},
        ...(gate ? { method:'POST', body:JSON.stringify({page:'1',size:'50',lang:'cn',filter_empty_content:1}) } : {})
      })
      if (!res.ok) throw Error('HTTP ' + res.status)
      const next = parseNews(f.source,await res.text(),now)
      if (!next.length) throw Error('无有效近期内容')
      items.push(...next)
      return { name:f.source, ok:true, at:now }
    } catch (error) {
      console.warn(f.source, error.cause?.code || error.message)
      return { name:f.source, ok:false, at:previous.sources?.find(s=>s.name===f.source)?.at || 0 }
    }
  }))
  return { updated:now, sources, items:combine([...items,...(previous.items || [])],now) }
}

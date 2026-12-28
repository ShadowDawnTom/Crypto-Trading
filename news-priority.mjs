import { hour } from './assets.mjs'

const uncertain = /否认|不实|辟谣|传闻|网传|据传|消息人士|疑似|可能|或将|未经证实|未获|并未|尚未|未通过|未批准|没有发生|未发生|取消|澄清|未确认|传言|谣言/
const future = /将于|即将|拟于|拟将|拟推|拟议|预计|计划|有望|预告|提议|申请|提案|预测|概率|或将/
const marketing = /瓜分|抽奖|福利|赢取|奖励|邀请好友|返佣|广告|促销|空投活动|限时|交易大赛|理财活动|年化收益率/
export const outage = /停块|停止出块|出块中断|主网.{0,4}(?:宕机|中断|瘫痪)|网络宕机/
const roundup = /^(?:早报|晚报|日报|午报|周报|快讯汇总|今日回顾|一周回顾|隔夜速览)|重要事件一览|每日精选/

// 小数点、正负号和百分号不能随标点一起丢掉，否则不同金额的快讯可能被合并。
function titleKey(title) {
  return title.normalize('NFKC').toLowerCase().replace(/(?<!\d)\.|\.(?!\d)|[^\p{L}\p{N}.%+\-]/gu, '')
}

// 近似标题先核对资产、数值和动作方向，避免把同币不同事件或相反的净流向当成佐证。
function signature(r, key) {
  const tokens = key.match(/[a-z]+|[+\-]?\d+(?:\.\d+)?(?:亿|千万|百万|万|千|%)?|净流入|净流出|转入|转出|下架|上线|加息|降息|增持|减持|下跌|上涨|突破|跌破|否决|批准|通过|拒绝|暂停|恢复|被盗|攻击|解锁|销毁|买入|卖出/g)
  return JSON.stringify([r.category, r.stance, [...(r.symbols || [])].sort(), tokens,
    uncertain.test(key), future.test(key), r.plan?.at])
}

function similar(a, b) {
  if (Math.min(a.length, b.length) < 14) return false
  const pairs = s => new Set(Array.from(s.slice(1), (c, i) => s[i] + c))
  const left = pairs(a), right = pairs(b)
  let matches = 0
  for (const pair of left) if (right.has(pair)) matches++
  return 2 * matches >= 0.88 * (left.size + right.size)
}

/** 将新旧报道按发布时间合并，返回副本。只接受配置来源的原文链接，每个其他来源最多一条。 */
export function joinReports(items, feeds) {
  const urls = new Map(), titles = new Map(), groups = new Map()
  const out = []
  for (const r of [...items].sort((a, b) => b.at - a.at)) {
    const key = titleKey(r.title)
    const tag = signature(r, key)
    const group = groups.get(tag) || []
    const exact = urls.get(r.url) || titles.get(key)
    const match = exact || group.find(g => g.row.source !== r.source && g.row.at - r.at <= 12 * hour && similar(g.key, key))
    const entry = match || { key, row: { ...r, corroboration: [] } }
    const row = entry.row
    if (!match) {
      out.push(row)
      group.push(entry)
      groups.set(tag, group)
      if (r.url) urls.set(r.url, entry)
      titles.set(key, entry)
    }
    // 重复链接的标题若已改写，或同标题相隔超过一天，不把旧证据转给新消息。
    if (row.at - r.at > 24 * hour || (exact && key !== entry.key)) continue
    if (!row.plan && r.plan) row.plan = r.plan
    for (const ref of [r, ...(Array.isArray(r.corroboration) ? r.corroboration : [])]) {
      const domain = feeds.find(f => f.source === ref?.source)?.domain
      if (!domain || ref.source === row.source || ref.url === row.url ||
          row.corroboration.some(c => c.source === ref.source)) continue
      // 缓存中保留的外链与订阅原文使用同一域名约束。
      if (!URL.canParse(ref.url)) continue
      const url = new URL(ref.url)
      if (url.protocol !== 'https:' || url.username || url.password || ![domain, 'www.' + domain].includes(url.hostname)) continue
      row.corroboration.push({ source: ref.source, url: url.href })
    }
  }
  return out
}

// 只读明确标为美元或 USDT 的金额，代币数量、总市值和转账金额本身不代表流动性冲击。
function dollars(text) {
  const m = text.replaceAll(',', '').match(/(\d+(?:\.\d+)?)\s*(亿|千万|百万|万|千)?\s*(?:美元|USDT)/i)
  return m ? +m[1] * ({ 亿: 1e8, 千万: 1e7, 百万: 1e6, 万: 1e4, 千: 1e3 }[m[2]] || 1) : 0
}

/** 先按事件性质给底分，金额只在对应的具体事件中使用。分数衡量阅读优先级，不预测涨跌。 */
function topic({ title, summary = '', category }) {
  const text = title + ' ' + summary
  const amount = dollars(text)
  // 旧事汇总、找回资金和已恢复服务不能当作新一轮冲击。
  if (roundup.test(title)) return [24, '多条事件汇总，优先查看原始快讯']
  if (/恢复出块|恢复提[币现]|恢复运行|恢复正常|已修复|已追回|已恢复锚定/.test(title)) return [57, '事件进展，需确认恢复范围']
  if (outage.test(title)) return [82, '出块或网络服务中断，影响链上结算']
  if (/被盗|遭窃|被黑|遭.{0,6}攻击|遭入侵|脱锚|资金损失|私钥泄露|暂停提现|暂停提币/.test(title)) {
    // 只对直接提及的大平台、主流稳定币或有明确损失规模的事件提高等级。
    if (/(?:USDT|USDC|Tether|泰达币).{0,6}脱锚|(?:币安|Binance|Coinbase|OKX|Bybit|Gate).{0,6}(?:暂停提[币现]|遭攻击|被黑)/i.test(title)) {
      return [86, '主流稳定币或交易平台发生风险事件']
    }
    const loss = text.match(/(?:被盗|损失|盗取|遭窃|窃取)[^\d，。]{0,14}([\d,.]+\s*(?:亿|千万|百万|万|千)?\s*(?:美元|USDT))/i)
    if (loss && dollars(loss[1])>=1e7) return [84, '报道的安全损失达千万美元']
    if (/紧急关闭|暂停提[币现]|暂停服务|紧急停运/.test(title)) return [70, '安全事件影响用户使用或提款']
    return [60, '项目安全事件，需核对受影响资金范围']
  }
  if (/漏洞|攻击|安全事件/.test(title)) return [61, '涉及安全风险']
  if (/解锁|代币释放|增发/.test(title)) {
    const ratio = text.match(/占.{0,8}流通.{0,8}?(\d+(?:\.\d+)?)\s*%/)
    const pct = Number(ratio?.[1] || 0)
    if (pct >= 5 || amount >= 1e8) return [78, pct >= 5 ? '占流通量至少 5%' : '释放规模达 1 亿美元']
    if (pct >= 1 || amount >= 1e7) return [58, '释放规模达流通量 1% 或千万美元']
    return [35, '供应变化，需核对流通占比']
  }
  if (/下架|下线|移除交易|终止交易|停运|停止运营|暂停充提|暂停交易|流动性枯竭|挤兑/.test(title)) return [72, '可能影响交易或退出渠道']
  if (/美联储|FOMC|美国.{0,10}(CPI|非农|PCE|通胀)|央行/.test(title) &&
      /公布|宣布|维持|决议|加息|降息|初值|前值|预期|录得|实际|同比|环比/.test(title)) return [77, '利率或宏观数据影响广泛']
  if (/正式批准|获批|批准上市|SEC.{0,12}批准|通过法案|法案.{0,8}通过|正式生效|法院裁定|发布禁令|全面禁止/i.test(title)) return [76, '政策准入或法律决定']
  if (/ETF/i.test(title) && /净流入|净流出|净申购|净赎回/.test(title)) {
    return amount >= 1e8 ? [74, 'ETF 净流动规模达 1 亿美元'] : [56, 'ETF 资金净流动']
  }
  if (/巨鲸|转账|转入|转出|转移|转至|转向交易所/.test(title) && !/卖出|购入|买入|清仓/.test(title)) return [22, '转账本身不能证明买卖']
  if (/爆仓|清算/.test(title)) return [amount >= 1e8 ? 63 : 38, '涉及杠杆清算']
  if (/\] OI\b/.test(title)) return [16, '持仓量异动播报']
  if (/突破|跌破|涨幅|跌幅|报\s*\d|现价|短线拉升|短线下跌|上涨|下跌/.test(title)) return [16, '常规价格播报']
  if (/硬分叉|主网升级|网络升级|停机维护|上线|上架|开放交易|新增交易/.test(title)) return [48, '网络或交易渠道变动']
  if (/宏观|政策/.test(category)) return [48, '宏观或监管动态']
  if (/回购|销毁|抛售|增持|减持|融资|收购/.test(title)) return [45, '资金或供应变化']
  return [28, '一般市场动态']
}

/** 返回按分数、发布时间排序的新数组。跨源报道只提供线索，不代表各来源独立核实。 */
export function rankReports(items, now) {
  return items.map(r => {
    let [score, reason] = topic(r)
    const reasons = [reason]
    const age = Math.max(0, now - r.at) / hour
    if (age <= 2) { score += 8; reasons.push('近 2 小时发布') }
    else if (age <= 12) { score += 4; reasons.push('近 12 小时发布') }
    else if (age >= 24) {
      score -= Math.min(36, 8 * Math.floor(age / 24))
      reasons.push('发布已超一天')
    }
    if (r.corroboration.length) {
      score += 6 * r.corroboration.length
      reasons.push('多来源同题报道')
    }
    // 即使多家转载，营销、传闻和待落地事项仍需限分。
    if (marketing.test(r.title)) {
      score = Math.min(score, 12)
      reasons.push('推广活动')
    } else if (uncertain.test(r.title) || r.stance === '待核实' && !/暂停/.test(r.title)) {
      score = Math.min(score, 35)
      reasons.push('信息待核实')
    } else if (/分析师|呼吁|警告|个人观点|或将|或进一步|押注|市场预期|预测|认为/.test(r.title)) {
      score = Math.min(score, 42)
      reasons.push('评论或预测')
    } else if (future.test(r.title) || r.plan?.at > now) {
      score = Math.min(score - 8, 74)
      reasons.push('尚未落地')
    }
    score = Math.max(0, Math.min(100, score))
    const priority = score >= 80 ? '重大' : score >= 50 ? '重要' : '一般'
    return { ...r, priority, score, reasons }
  }).sort((a, b) => b.score - a.score || b.at - a.at)
}

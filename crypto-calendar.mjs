// 2026 年 12 月 26 日核对。解锁按第三方日程估算，数量和日期可能调整。
const estimate = '第三方预估'
const meeting = '会议日程'
const project = '项目计划'

/**
 * 将日程及关注币种转成看板事件。只有日期时沿用宏观日历的北京时间中午排序，
 * 界面只展示原始日期及所属时区。具体时刻统一用带 Z 的 UTC 时间。
 */
function event(date, kind, category, symbols, source, url, title, summary, impact) {
  const dayOnly = date.length === 10
  const zone = dayOnly && kind === meeting ? '举办地' : 'UTC'
  const at = Date.parse(dayOnly ? date + 'T12:00:00+08:00' : date)
  return { at, dayOnly, zone, kind, category, symbols, source, url, title, summary, impact }
}

export const cryptoCalendar = [
  event('2026-12-29T14:00:00Z', meeting, '开发者会议', ['ETH'], '以太坊基金会',
    'https://pq.ethereum.org/briefs/acde251/',
    '以太坊核心开发者执行层会议 #252',
    '会议将讨论 Glamsterdam 和 Hegotá，开发者争取在本次会议敲定 Hegotá 规范。',
    '若规范仍有分歧，客户端团队可能需要调整开发和测试计划。'),
  event('2026-12-30', estimate, '代币解锁', ['LIT'], 'Tokenomist',
    'https://tokenomist.ai/lighter',
    'Lighter 团队与投资人代币预计开始线性释放',
    'Tokenomist 预计 LIT 将分批释放。不同平台对起始日的估算有差异，实际进度以项目披露为准。',
    '若新增代币陆续转入交易所，卖方供给可能增加。可对照实际转账与现货成交量。'),
  event('2027-01-01T00:00:00Z', estimate, '代币解锁', ['SUI'], 'Tokenomist',
    'https://tokenomist.ai/wenunlocks/sui',
    'Sui 预计解锁约 1,284 万枚 SUI',
    '本轮预计涉及社区储备、早期贡献者和 Mysten Labs 金库。',
    '若接收方继续持有或用于生态激励，短期内进入交易市场的数量可能低于解锁量。'),
  event('2027-01-06T00:00:00Z', estimate, '代币解锁', ['HYPE'], 'Tokenomist',
    'https://tokenomist.ai/wenunlocks/hyperliquid',
    'Hyperliquid 核心贡献者预计解锁约 992 万枚 HYPE',
    '这是核心贡献者分配计划的估算值，实际领取数量和时间仍待确认。',
    '若领取后出现大额转入交易所的记录，需结合市场深度观察短期波动。'),
  event('2027-01-06', meeting, '行业会议', ['ETH'], '哥伦比亚大学',
    'https://www.engineering.columbia.edu/columbia-cryptoeconomics-cce-workshop',
    '哥伦比亚大学加密经济学研讨会开幕',
    '1 月 6 至 7 日在纽约举行，讨论区块空间定价、交易费分配和最大可提取价值（MEV）。',
    '若研究成果进入协议提案，可能影响验证者和区块构建者的收入分配。'),
  event('2027-01-13', meeting, '行业会议', ['BTC', 'ETH'], 'CfC St. Moritz',
    'https://cfc-stmoritz.com/',
    '圣莫里茨数字资产会议开幕',
    '1 月 13 至 15 日在瑞士举行，参会者包括基金、家族办公室和数字资产行业决策者。',
    '若机构公布具体投资或托管安排，可进一步核对资金规模与执行时间。'),
  event('2027-01-16', estimate, '代币解锁', ['ARB'], 'Tokenomist',
    'https://tokenomist.ai/arbitrum',
    'Arbitrum 预计解锁约 9,260 万枚 ARB',
    '预计涉及投资人、团队及顾问的代币份额。',
    '若集中转入交易所且买盘较薄，价格波动可能放大。实际出售量仍需跟踪。'),
  event('2027-01-18T12:00:00Z', estimate, '代币解锁', ['ONDO'], 'Tokenomist',
    'https://tokenomist.ai/wenunlocks/ondo-finance',
    'Ondo 预计解锁约 19.4 亿枚 ONDO',
    'Tokenomist 将三类分配份额列入本轮集中解锁计划，实际流通量变化取决于后续转账。',
    '若短期可交易供给增长快于买盘，市场承接压力可能增加。'),
  event('2027-01-20T11:00:00Z', estimate, '代币解锁', ['ZRO'], 'Tokenomist',
    'https://tokenomist.ai/wenunlocks/layerzero',
    'LayerZero 预计解锁约 2,328 万枚 ZRO',
    '本轮预计释放三类分配份额，规模与上月接近。',
    '若交易所净流入较上次解锁明显增加，需留意流动性与成交价差变化。'),
  event('2027-01-26T14:40:23Z', project, '网络升级', ['ETH'], '以太坊基金会',
    'https://pq.ethereum.org/library/',
    '以太坊计划激活 Glamsterdam 主网升级',
    '主网计划在第 505,600 个周期激活升级，最终安排仍以以太坊官方通知为准。',
    '若节点升级进度不一，部分平台可能临时调整 ETH 充提安排。'),
  event('2027-02-01', meeting, '行业会议', ['BTC', 'ETH', 'ONDO'], 'CoinDesk',
    'https://consensus-hongkong.coindesk.com/',
    'Consensus 香港大会开幕',
    '2 月 1 至 3 日举行，展区于 2 至 3 日开放。议题包括资产代币化、稳定币和机构金融。',
    '若会上公布代币化资产合作，可关注发行规模、支持网络及产品上线时间。'),
  event('2027-02-26', meeting, '行业会议', ['BTC'], 'Adopting Bitcoin',
    'https://za27.adoptingbitcoin.org/',
    '开普敦 Adopting Bitcoin 大会开幕',
    '2 月 26 至 27 日在南非开普敦举行，聚焦比特币在非洲南部的实际应用。',
    '若有支付试点落地，可用后续商户覆盖和实际交易笔数评估采用情况。')
]

import { hour, universe } from './assets.mjs'
import { moving } from './indicators.mjs'
import { coinIcon } from './coins.mjs'
import { fmt, price, delta, escape, tabs, dot } from './ui.mjs'

const day = 24*hour
const date = t => new Date(t).toISOString().slice(0,10)
const time = t => new Date(t).toISOString().slice(0,16).replace('T',' ')
const pct = n => n==null ? '—' : fmt(n)+'%'
const days = n => n==null ? '—' : fmt(n,1)+' 天'
const money = n => delta(n,'')
const sum = (rows,key) => rows.reduce((total,row)=>total+row[key],0)
const names = {reduce:'日线减仓',daily:'日线缓冲',edge:'日线原边界',weekly:'周线突破',filter:'周线过滤',confirm:'两日确认',fixed:'固定 3%'}
const rules = {
  reduce:'日线突破，止损预留波动空间。连续亏损 3 笔后新仓减半，直到一笔平仓不再亏损。',
  daily:'日线突破，止损预留波动空间。每次使用相同的风险比例。',
  edge:'日线突破，直接用原密集区另一侧止损，不加波动缓冲。',
  weekly:'仅在整周收盘突破后开仓，止损按周线波动放宽。',
  filter:'日线突破还需上周收盘在周 MA20 同侧。做多要求在上方，做空要求在下方。',
  confirm:'日线突破后再等一天，第二天收盘仍在突破方向的均线带外才开仓。',
  fixed:'日线连续三天六线宽度不超过收盘价的 3%，其余沿用日线缓冲规则。'
}
const metric = (label,value,note) => `<div><small>${label}</small><strong class="numeric">${value}</strong><span class="muted">${note}</span></div>`
const side = p => p.side===1 ? '<b class="up">多</b>' : '<b class="down">空</b>'
const reason = p => ({end:'期末估值',target:'止盈',stop:'止损'})[p.reason]
const asset = s => `<span class="asset">${coinIcon(s,19)}<b>${escape(s)}</b></span>`
const choices = (key,options,id) => tabs(key,options,id,'segment sim-tabs')
const table = (headers,body,cls='') => `<div class="scroll ${cls}"><table><thead><tr>${headers.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`

/** 复盘使用当次合约的完整预热数据。切换日周图不改变策略，逐笔定位时自动给入场前留出观察空间。 */
function replayChart(report,state,mode,colors) {
  const {historyChart:frame='curve'} = state
  const nav = choices('history-chart',[['curve','净值走势'],['daily','日线图'],['weekly','周线图']],frame)
  let chart, title, legend, controls='',note=''
  if (frame==='curve') {
    const ids = [...new Set([mode.id,'daily','edge'])]
    const lines = ids.map((id,i)=>({
      name:names[id],values:report.list.find(x=>x.id===id).curve,color:['#19bf98','#739cfb','#dd9953'][i]
    }))
    title = '<h2>累计净收益率</h2>'
    chart = {lines,end:report.to,interval:day,utc:true}
    legend = `<div class="legend">${lines.map(l=>`<button data-focus="${l.name}" aria-pressed="false">${dot(l.color)}${l.name} ${delta(l.values.at(-1))}</button>`).join('')}</div>`
    const {positive,count,worst} = mode.rolling
    note = `滚动 365 天有 ${positive} / ${count} 个窗口盈利，最差 ${delta(worst)}。窗口相互重叠，持仓跨天延续。`
  } else {
    const trade = state.trade==null ? null : mode.trades[state.trade]
    const s = trade?.s??state.contract
    const rows = report.bars[s][frame]
    const lines = moving(rows.map(r=>r[4])).lines.map((l,i)=>({
      name:l.name,values:l.values.slice(119),color:colors[i],dash:!!(i%2)
    }))
    const end = rows.at(-1)[0], interval = frame==='weekly' ? 7*day : day
    const initialCount = trade ? Math.max(64,Math.ceil((trade.to-trade.from)/interval)+42) : 96
    const initialOffset = trade ? Math.floor((end-trade.to)/interval)-10 : 0
    chart = {key:'swing-'+s+frame+(trade?.from??'')+mode.id,initialCount,initialOffset,trade,utc:true,lines,
      bars:rows.slice(119).map(row=>row.slice(1)),end,interval}
    title = choices('contract',universe.map(s=>[s,s]),s)
    legend = `<div class="legend ma-legend">${lines.map(l=>`<button data-focus="${l.name}" aria-pressed="false"><i style="color:${l.color};border-top-style:${l.dash?'dashed':'solid'}"></i>${l.name}<span style="color:${l.color}"></span></button>`).join('')}</div>`
    controls = `<div class="candle-tools"><small id="window-label"></small>
      <button data-pan="older" aria-label="查看更早">‹</button><button data-pan="newer" aria-label="查看更晚">›</button>
      <button data-pan="out" aria-label="缩小 K 线">−</button><button data-pan="in" aria-label="放大 K 线">+</button>
      <button data-pan="reset">回到最新</button></div>`
    note = trade ? `${s} ${side(trade)}　${date(trade.from)} 开仓 ${price(trade.entry)}　<span class="down">止损 ${price(trade.stop)}</span>　<span class="up">止盈 ${price(trade.target)}</span>　${reason(trade)} ${price(trade.exit)}　${money(trade.pnl)} USDT`
      : `币安 ${s}USDT 永续 · 横轴为 UTC 开盘日。仅显示完整 K 线，点击下方逐笔记录可定位到交易区间。`
  }
  const label = chart.bars ? '合约 K 线与六条均线，可拖动缩放' : '方案累计净收益对比'
  return {chart,html:`<section class="panel research" id="swing-chart">
    <div class="panel-head">${title}${nav}</div>${legend}
    <div class="plot sim-plot ${chart.bars?'candles':''}" id="plot" tabindex="0" aria-label="${label}"></div>
    ${controls}<div class="sim-note muted">${note}</div></section>`}
}

/** 分币和分方向为同一组交易的两种拆法。费用已计入净损益，期末结清单独标明。 */
function breakdown(mode) {
  const groups = [...universe,1,-1].map(key=>{
    const rows = mode.trades.filter(t=>t.s===key || t.side===key)
    const closed = rows.filter(t=>t.reason!=='end')
    const wins = closed.filter(t=>t.pnl>0).length
    const name = key===1 ? '全部多单' : key===-1 ? '全部空单' : asset(key)
    return `<tr><td>${name}</td><td>${wins} / ${closed.length}</td><td>${pct(closed.length ? 100*wins/closed.length : null)}</td>
      <td>${fmt(sum(rows,'fees'))}</td><td>${money(sum(rows,'funding'))}</td><td>${money(sum(closed,'pnl'))}</td><td>${money(sum(rows,'pnl'))}</td></tr>`
  }).join('')
  const trades = mode.trades.map((p,i)=>({p,i})).sort((a,b)=>b.p.from-a.p.from).map(({p,i})=>`<tr>
    <td><button class="btn" data-trade="${i}" title="定位到入场 K 线">${escape(p.s)} ${side(p)} ↗</button></td>
    <td>${date(p.from)}${p.reduced?' · 半仓':''}</td><td>${price(p.entry)}</td><td>${price(p.stop)}</td><td>${price(p.target)}</td>
    <td>${time(p.to)}</td><td>${reason(p)} · ${price(p.exit)}</td><td>${days((p.to-p.from)/day)}</td>
    <td>${money(p.funding)}</td><td>${delta(p.r,'R')}</td><td>${money(p.pnl)}</td></tr>`).join('')
  return `<section class="panel research"><div class="panel-head"><h2>收益来自哪里</h2><small>单位 USDT · 同一批交易分别按币种、方向汇总</small></div>
    ${table(['币种 / 方向','盈利 / 平仓','胜率','手续费','资金费收支','已平仓净损益','含期末净损益'],groups)}
    <div class="panel-head"><h2>逐笔复盘 <span class="count">${mode.trades.length}</span></h2><small>点击币种查看入场和保护位 · UTC</small></div>
    ${table(['定位 K 线','开仓日','入场','止损','目标 3R','退出所在 4H 收盘','退出价','持有约','资金费收支','净倍数','净损益'],trades,'sim-fills')}
    <div class="sim-note muted">按触发所在 4 小时区间的结束时刻记录持有时间。1R 是入场到止损的计划价差对应的金额。实际净倍数包含滑点、手续费与资金费。期末估值已扣假设平仓成本，未计入胜率。</div></section>`
}

/** 离线研究独立展示，不回填现有模拟账户。主区间和另外三次从现金重跑的结果并列，避免把重叠样本相加。 */
export function swingView(report,state,colors) {
  const {from,to,list,earliest} = report
  const mode = list.find(x=>x.id===state.scenario)??list[0]
  const {id,recent,long,early} = mode
  const range = (a,b)=>date(a)+' 至 '+date(b-1)
  const {chart,html:graph} = replayChart(report,state,mode,colors)
  const scenario = choices('scenario',list.map(x=>[x.id,names[x.id]]),id)
  const comparisons = list.map(r=>`<tr><td><button class="btn" data-scenario="${r.id}" aria-pressed="${r.id===id}">${names[r.id]} ${r.id===id?'✓':'↗'}</button></td>
      <td>${delta(r.ret)}</td><td>${delta(r.annual)}</td><td>${delta(r.dd)}</td><td>${pct(r.win)}</td><td>${r.closed}</td><td>${days(r.holding)}</td>
      <td>${delta(r.stress)}</td><td>${delta(r.recent.ret)}</td><td>${delta(r.long?.ret)}</td></tr>`).join('')
  const periods = [['主区间',from,to,mode],['最后一年',to-365*day,to,recent],['早期',earliest,from,early],['延长样本',earliest,to,long]]
  const segments = periods.filter(row=>row[3]).map(([name,a,b,r])=>`<tr><td>${name}</td><td>${range(a,b)}</td>
    <td>${delta(r.ret)}</td><td>${delta(r.annual)}</td><td>${delta(r.dd)}</td><td>${pct(r.win)}</td><td>${r.wins} / ${r.closed}</td>
    <td>${money(r.realized)}</td><td>${money(r.marked)}</td></tr>`).join('')
  const html = `<section class="panel research">
    <div class="panel-head"><h2>双均线突破 <span class="pill">1 : 3</span></h2><small>币安 USDT 永续 · ${range(from,to)} UTC · 历史回测</small></div>
    <div class="swing-options">${scenario}</div>
    <div class="sim-metrics">
      ${metric('累计净收益',delta(mode.ret),'期末 '+fmt(mode.net,0)+' USDT')}
      ${metric('复合年化',delta(mode.annual),'本金 100 万 USDT')}
      ${metric('最大回撤',delta(mode.dd),'最多连亏 '+mode.worst+' 笔')}
      ${metric('平仓胜率',pct(mode.win),mode.wins+' 胜 / '+mode.closed+' 笔 · 持有中位 '+days(mode.holding))}
    </div>
    <div class="sim-note">${rules[id]}　<span class="muted">已平仓 ${money(mode.realized)}，另有 ${mode.open} 笔期末估值 ${money(mode.marked)} USDT。</span>
      ${mode.closed<10?'<strong class="warn"> 平仓不足 10 笔，样本很少。</strong>':''}</div>
    <details><summary>查看开多、开空、止损与成本规则</summary><div class="sim-note muted">
      观察 MA 和 EMA 各 20、60、120 周期。连续三根密集，取六线区间的上下沿。收盘新突破上沿且高于当根六线、MA20 上行时做多，向下跌破且 MA20 下行时做空。下一根开盘回到区间则取消。<br>
      除固定 3% 外，六线带宽占收盘价比例处于此前 90 日或 26 周最窄的四分之一，且价差不超过 3 倍 ATR14，才认定密集。周一 00:00 UTC 换周。<br>
      缓冲止损在密集区另一侧再放宽 0.5 ATR，至少距入场 1.5 ATR。目标固定 3R，触及退出，不移动止损。单笔计划风险最多为权益的 0.5%，开仓单币名义仓位最多 7.5%，组合最多 30%。<br>
      单边手续费 0.10%、滑点 0.05%，资金费用历史费率及合约开盘价估算。4H 内双触优先止损，回撤按 4H 收盘净值统计。未模拟强平、深度与排队。本次因开盘、仓位或目标限制放弃 ${mode.skipped} 次信号。<br>
      <a href="https://ethbitbrother.com/" target="_blank" rel="noopener noreferrer">币哥公开教学 ↗</a>　<a href="https://ethbitbrother.com/tools/risk-reward-calculator/" target="_blank" rel="noopener noreferrer">赔率与仓位 ↗</a>　参数和减仓规则为本地研究设定，仅供模拟复盘。
    </div></details></section>
    ${graph}
    <section class="panel research"><div class="panel-head"><h2>七种规则对照</h2><small>点击规则切换复盘 · 双倍成本仅翻倍手续费和滑点</small></div>
      ${table(['开仓规则','净收益','复合年化','最大回撤','胜率','平仓数','持有中位','双倍成本','最后一年','延长样本'],comparisons)}
      <div class="panel-head"><h2>${names[id]} · 分段复核</h2><small>每段从空仓独立开始，区间有重叠</small></div>
      ${table(['样本','日期 · UTC','净收益','复合年化','最大回撤','胜率','盈利 / 平仓','已平仓 USDT','期末估值损益'],segments)}
      <div class="sim-note muted">周线需要 120 周均线和额外 26 周带宽历史，早期未就绪。减仓规则是在观察到连亏后加入的，所有区间都属于历史研究，未验证未来收益。</div>
    </section>${breakdown(mode)}`
  return {html,chart}
}

import { readFile, writeFile, rename } from 'node:fs/promises'
import { hour, universe } from './assets.mjs'
import { prepareSwing, runSwing } from './swing.mjs'

const path = file => new URL(file,import.meta.url)
const load = async file => JSON.parse(await readFile(path(file),'utf8'))
const day = 24*hour
// 首个完整季度的周一起算，确保所有币都已有 120 周均线和 26 周历史宽度。
const from = Date.UTC(2023,9,2)
const sample = prepareSwing(await load('swing-history.json'))
const to = sample.end
const modes = {
  reduce:{reduce:true}, daily:{}, edge:{buffered:false}, weekly:{weekly:true},
  filter:{filter:true}, confirm:{confirm:true}, fixed:{fixed:true}
}

/** 统计整段表现，胜率和持有天数只算规则平仓，期末估值单列。曲线用于展示，不反推回撤。 */
function stats(run) {
  const {ret,dd,annual,trades,net} = run
  const closed = trades.filter(t=>t.reason!=='end')
  const wins = closed.filter(t=>t.pnl>0).length
  const days = closed.map(t=>(t.to-t.from)/day).sort((a,b)=>a-b)
  const n = days.length
  const holding = n ? (days[Math.floor((n-1)/2)]+days[Math.floor(n/2)])/2 : null
  let streak = 0, worst = 0
  for (const t of closed) {
    streak = t.pnl<0 ? streak+1 : 0
    worst = Math.max(worst,streak)
  }
  const realized = closed.reduce((a,t)=>a+t.pnl,0)
  const marked = trades.filter(t=>t.reason==='end').reduce((a,t)=>a+t.pnl,0)
  if (Math.abs(realized+marked+1_000_000-net)>1e-6) throw Error('逐笔盈亏与净值不一致')
  return {ret,dd,annual,net,wins,closed:n,win:n ? wins/n*100 : null,holding,worst,realized,marked,open:trades.length-n}
}

/** 固定同一币池与资金，每个时间段都从现金单独重放。延长日线样本时不能用尚未预热的周线突破。 */
function compare([id,config]) {
  const run = runSwing(sample,config,from)
  const stress = runSwing(sample,config,from,to,2)
  const replay = (a,b) => stats(runSwing(sample,config,a,b))
  const recent = replay(to-365*day,to)
  const early = config.weekly ? null : replay(sample.fundingStart,from)
  const long = config.weekly ? null : replay(sample.fundingStart,to)
  const annualWindows = run.curve.slice(365).map((v,i)=>100*((100+v)/(100+run.curve[i])-1))
  const rolling = {count:annualWindows.length,positive:annualWindows.filter(v=>v>0).length,worst:Math.min(...annualWindows)}
  return {id,...stats(run),stress:stress.ret,recent,early,long,rolling,skipped:run.skipped,
    trades:run.trades,curve:run.curve.map(v=>+v.toFixed(5))}
}

const list = Object.entries(modes).map(compare)
// 仅提供复盘所需的已聚合价格，不随每次行情刷新传输原始 4H 历史或模拟账本。
const bars = Object.fromEntries(universe.map(s=>{
  const {daily,weekly} = sample.market[s]
  return [s,{daily,weekly}]
}))
const json = JSON.stringify({from,to,earliest:sample.fundingStart,list,bars})+'\n'
await writeFile(path('swing-next.json'),json,{encoding:'utf8'})
const saved = await load('swing-next.json')
if (JSON.stringify(saved)+'\n'!==json || saved.list.some(r=>!(r.net>0) || r.curve.length!==1+(to-from)/day)) {
  throw Error('双均线报告复读失败')
}
await rename(path('swing-next.json'),path('swing-report.json'))
console.table(saved.list.map(({id,ret,annual,dd,closed,win,holding,stress,recent,early,long})=>
  Object.fromEntries(Object.entries({id,ret,annual,dd,closed,win,holding,stress,recent:recent.ret,early:early?.ret,long:long?.ret})
    .map(([key,v])=>[key,typeof v==='number' ? +v.toFixed(2) : v]))))

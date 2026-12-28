import { universe } from './assets.mjs'
import { tactics } from './spot-tactics.mjs'

const core = universe
export const pool = [...core,'XRP','LINK','ADA','LTC','DOGE','BCH','TRX','XLM']
const entries = rows=>Object.fromEntries(rows)
const trend = r=>r.c>r.ma100 && r.ret30>0
const score = r=>0.5*r.ret21+0.3*r.ret60+0.2*r.ret90
const quality = r=>score(r)/Math.max(r.vol60,0.10)
const inverse = r=>1/Math.max(0.1,r.vol60)
const positive = r=>r.ret30>0
const monday = t=>new Date(t).getUTCDay()===1
const monthly = t=>new Date(t).getUTCDate()===1
const every = ()=>true

/** 每个席位有固定风险预算，波动增大只减仓。空缺的席位保留现金，避免少数币吃满组合。 */
function slots(x,picks,n,risk=0.14) {
  return entries(picks.map(s=>[s,Math.min(0.6,risk/Math.max(x[s].vol20,x[s].vol60,0.1))/n]))
}

/** 只用昨日横截面排序，同分按固定币池次序。无符合条件的币时腾回现金。 */
function top(x,coins,n,eligible,rank) {
  return coins.filter(s=>eligible(x[s],s,x)).sort((a,b)=>rank(x[b])-rank(x[a])).slice(0,n)
}

// 各信号独立维护实际持仓日龄。没有某个币的信号时，不把剩余预算加给其他币。
const technical = tactics.map(({id,group,name,rule,enter,exit})=>({
  id,group,name,rule:rule+' 四币分配四个席位，每日判断。',
  decide:({x,y,ages})=>slots(x,core.filter(s=>ages[s] ? !exit(x[s],y[s],ages[s]) : enter(x[s],y[s])),4)
}))

/** 横向强弱、趋势和风险类模型都用同一套多头成交约束。周频统一周一换仓。 */
function rotate(id,name,rule,rank,eligible=trend,{n=3,coins=pool,gate=()=>true,clock=monday,group='相对强弱'}={}) {
  const schedule = clock===monthly?'每月首日':clock===every?'每日':'每周一'
  const set = coins===core?'四币':'十二币'
  return {id,group,name,rule:`${schedule}在${set}中最多选 ${n} 个。${rule}`,
    decide:({x,t})=>!clock(t)?null:gate(x)?slots(x,top(x,coins,n,eligible,rank),n):{}}
}

const rising = '收盘高于 MA100 且 30 日上涨，'
const broad = x=>pool.filter(s=>x[s].c>x[s].ma50).length>=7
const upBTC = x=>x.BTC.c>x.BTC.ma100
const momentum = [
  rotate('topweek','周度双强','14 日涨幅为正，取涨幅最高者。',r=>r.ret14,r=>r.ret14>0,{coins:core,n:2}),
  rotate('topday','每日双强','14 日涨幅为正，取涨幅最高者。',r=>r.ret14,r=>r.ret14>0,{coins:core,n:2,clock:every}),
  rotate('dualmom','双动量','30 日涨幅为正，取涨幅最高者。',r=>r.ret30,positive),
  rotate('multiwin','多窗口动量',rising+'按 21、60、90 日涨幅加权排名。',score),
  rotate('coreleader','核心四币轮动',rising+'按多窗口动量除以 60 日波动排名。',quality,trend,{coins:core,n:2}),
  rotate('monthmom','月度趋势','90 日涨幅为正，取涨幅最高者。',r=>r.ret90,r=>r.ret90>0,{clock:monthly}),
  rotate('skipweek','跳过最近一周',rising+'按 60 日前至 7 日前的涨幅排名。',r=>(1+r.ret60)/(1+r.ret7)),
  rotate('breadth','市场宽度','至少 7 币站上 MA50 时，选同时满足趋势条件的多窗口动量领先者。',score,trend,{gate:broad}),
  rotate('relbtc','跑赢比特币','BTC 站上 MA100 时，选 30 日上涨、站上 MA100 且涨幅不低于 BTC 的币。',r=>r.ret30,
    (r,s,x)=>trend(r)&&r.ret30>=x.BTC.ret30,{gate:upBTC}),
  rotate('pullleader','强势回调','60 日上涨、收盘在 MA100 上方且近 7 日下跌，优先 60 日涨幅高者。',r=>r.ret60,r=>r.ret60>0&&r.c>r.ma100&&r.ret7<0),
  rotate('liquid','成交额龙头',rising+'优先 20 日日均成交额最高者。',r=>r.v20),
  rotate('orderly','平稳上涨',rising+'按 20 日带方向的价格效率排名。',r=>r.eff20),
  rotate('nearhigh','靠近新高',rising+'按距 60 日最高收盘的距离由近至远选取。',r=>r.dd60),
  rotate('volumelead','资金流强度',rising+'按 20 日 CMF 从高到低。',r=>r.cmf20,r=>trend(r)&&r.cmf20>0),
  rotate('relativevol','波动调整动量',rising+'按多窗口动量除以 60 日波动排名。',quality),
  rotate('downratio','下行风险调整',rising+'按 60 日涨幅除以下行波动排名。',r=>r.ret60/Math.max(0.1,r.down60)),
  rotate('minvol','低波动趋势',rising+'按 60 日波动从小到大。',inverse,trend,{group:'防御配置',n:4}),
  rotate('mindown','低下行波动','BTC 站上 MA100 时，取 30 日上涨且下行波动最低者。',r=>-r.down60,positive,{group:'防御配置',gate:upBTC}),
  rotate('contrarian','逆向轮动','BTC 站上 MA100 时，在高于 MA100 的币里选 7 日跌幅最大的币。',r=>-r.ret7,r=>r.c>r.ma100&&r.ret7<0,{gate:upBTC,group:'均值回归'})
]

/** 逆波动配置的风险预算用加权单币波动之和估算，不依赖相关性持续稳定。 */
function balance(x,coins,budget=0.14) {
  if (!coins.length) return {}
  const total = coins.reduce((a,s)=>a+inverse(x[s]),0)
  const size = Math.min(0.60,budget*total/coins.length)
  return entries(coins.map(s=>[s,size*inverse(x[s])/total]))
}

const choose = (x,coins=core)=>coins.filter(s=>trend(x[s]))
const first = (x,s)=>slots(x,[s],1)
const best = (x,coins)=>slots(x,top(x,coins,1,trend,quality),1)
const disjoint = ['BTC','ETH','BNB','SOL','PAXG']
const gold = x=>trend(x.PAXG)?{PAXG:0.35}:{}
const weekly = (id,name,rule,fn,group='防御配置')=>({
  id,name,group,rule:'每周一，'+rule,decide:ctx=>monday(ctx.t)?fn(ctx):null
})
const defense = [
  weekly('riskparity','逆波动四币','四币按 60 日波动倒数分配，按 14% 波动预算缩仓。',({x})=>balance(x,core)),
  weekly('risktrend','逆波动趋势','四币符合趋势条件的按逆波动分配。',({x})=>balance(x,choose(x))),
  weekly('riskbroad','分散趋势','十二币符合趋势条件的按逆波动分配。',({x})=>balance(x,choose(x,pool))),
  weekly('riskswitch','宽度调仓','市场宽度至少 7 时用 16% 风险预算，否则用 6%，四币趋势逆波动分配。',({x})=>balance(x,choose(x),broad(x)?0.16:0.06)),
  weekly('drawrisk','回撤降仓','四币趋势逆波动。组合回撤达 5% 时将风险预算由 14% 降到 7%，回到 5% 内恢复。',({x,dd})=>balance(x,choose(x),dd<=-0.05?0.07:0.14)),
  weekly('riskshock','波动冲击','BTC 的 20 日波动超过 60 日的 1.3 倍时回到现金，其余按四币趋势逆波动分配。',({x})=>x.BTC.vol20>1.3*x.BTC.vol60?{}:balance(x,choose(x))),
  weekly('slowbtc','比特币慢趋势','仅 BTC 站上 MA200 且 90 日上涨时持有一个风险席位。',({x})=>x.BTC.ma200 && x.BTC.c>x.BTC.ma200&&x.BTC.ret90>0?first(x,'BTC'):{}),
  weekly('btcmix','比特币分档','BTC 站上 MA20、MA50、MA100 各获得 10% 配额。',({x})=>({BTC:[20,50,100].filter(n=>x.BTC.c>x.BTC['ma'+n]).length/10})),
  weekly('mafull','多周期共振','四币中 MA20、50、100 和同周期 EMA 均多头排列且站上 MA20 的分四个风险席位。',({x})=>slots(x,core.filter(s=>{
    const r=x[s]
    return r.c>r.ma20 && r.ma20>r.ma50 && r.ma50>r.ma100 && r.ema20>r.ema50 && r.ema50>r.ema100
  }),4)),
  weekly('cashgate','大盘择时','BTC 站上 MA100 时等权持有四币合计 30%，否则持有现金。',({x})=>upBTC(x)?entries(core.map(s=>[s,0.075])):{}),
  weekly('etheither','ETH 与 BTC','比较 BTC 和 ETH 的 30 日涨幅，持有上涨且更强的一方。',({x})=>slots(x,top(x,['ETH','BTC'],1,positive,r=>r.ret30),1),'强弱切换'),
  weekly('solbnb','SOL 与 BNB','SOL 与 BNB 中按波动调整动量择强，均不满足趋势则空仓。',({x})=>best(x,['SOL','BNB']),'强弱切换'),
  weekly('bigsmall','主流与山寨','比较四币和其余八币的 30 日平均涨幅，强势组内符合趋势条件的按逆波动分配。',({x})=>{
    const other = pool.slice(4)
    const avg = a=>a.reduce((v,s)=>v+x[s].ret30,0)/a.length
    return balance(x,choose(x,avg(core)>=avg(other)?core:other))
  },'强弱切换')
]

// 黄金代币单独列组，不计无风险利息。Gate 的交易历史较短，跨所结果采用共同可交易日期。
const hedges = [
  weekly('goldpair','BTC 与黄金','BTC 和 PAXG 中持有波动调整动量较强且满足趋势条件的一方。',({x})=>best(x,['BTC','PAXG']),'黄金分散'),
  weekly('goldrisk','五资产逆波动','四币与 PAXG 中满足趋势的按逆波动分配。',({x})=>balance(x,choose(x,disjoint)),'黄金分散'),
  weekly('goldgate','弱市黄金','BTC 站上 MA100 时持有四币趋势逆波动组合，否则 PAXG 满足趋势时配置 35%。',({x})=>upBTC(x)?balance(x,choose(x)):gold(x),'黄金分散'),
  weekly('goldcore','黄金与趋势','30% 配置 PAXG，四币趋势配置使用 10% 风险预算。',({x})=>({...balance(x,choose(x),0.10),PAXG:0.30}),'黄金分散'),
  weekly('goldrotate','宽度与黄金','至少 7 币站上 MA50 时选三只波动调整动量领先的趋势币，否则按黄金趋势持有 35% 或留现金。',({x})=>broad(x)?slots(x,top(x,pool,3,trend,quality),3):gold(x),'黄金分散')
]

export const systems = [...technical,...momentum,...defense,...hedges]

/** 只供事后敏感性检查，沿用四币和相同仓位公式，不用新参数重排初筛结果。 */
export function twoWindows(short,long) {
  return {decide:({x})=>slots(x,core.filter(s=>x[s]['ret'+short]>0 && x[s]['ret'+long]>0),4)}
}

/** 组合每次回放重新创建。保留最近周一的黄金方案目标，和当天双周期目标等权合并后统一成交。 */
export function mixedSpot() {
  const daily = twoWindows(30,90)
  const defensive = hedges.find(s=>s.id==='goldgate')
  let weeklyTarget = {}
  return {decide:ctx=>{
    weeklyTarget = defensive.decide(ctx)??weeklyTarget
    const today = daily.decide(ctx)
    return entries(disjoint.map(s=>[s,((today[s]??0)+(weeklyTarget[s]??0))/2]))
  }}
}

/** 周度比较股票代币与 BTC 的同币种计价涨幅，只买更强的一边，两者都弱时留现金。 */
export function stockPair(s) {
  return weekly('pair'+s,s+' 与 BTC','比较 30 日涨幅，仅持有正收益的较强者，目标仓位 20%。',({x})=>{
    const best = top(x,['BTC',s],1,positive,r=>r.ret30)[0]
    return best ? {[best]:0.2} : {}
  },'短样本')
}

import { day, runSpot } from './spot-engine.mjs'
import { systems, stockPair, pool, twoWindows, mixedSpot } from './spot-rules.mjs'

// 每个年度从 12 月 26 日开始。分段复核从现金起步，单段内逐年收益保留年末持仓。
export const start = Date.UTC(2020,11,26)
export const split = Date.UTC(2024,11,26)
export const last = Date.UTC(2025,11,26)
export const end = Date.UTC(2026,11,26)
const round = v=>+v.toFixed(5)
const compare = (a,b)=>100*((100+b)/(100+a)-1)
const date = t=>new Date(t).toISOString().slice(0,10)

/** 从净值计算完整年度和滚动年度分布。窗口互相重叠，只用于检查不同入场时间的敏感性。 */
export function summarize(run,from,to) {
  const {curve,ret,annual,dd,lowDD,longest,exposure,peakExposure,minCash,orders,limited,exits,charges,win,turnover} = run
  const years = []
  for (let t=from;t<to;) {
    const until = Date.UTC(new Date(t).getUTCFullYear()+1,11,26)
    if (until>to) throw Error('现货评测年度未对齐')
    years.push(compare(curve[(t-from)/day],curve[(until-from)/day]))
    t = until
  }
  const windows = curve.slice(365).map((v,i)=>compare(curve[i],v))
  const worst = Math.min(...windows)
  const positive = 100*windows.filter(v=>v>0).length/windows.length
  if (minCash<0 || peakExposure>100+1e-8 || !Number.isFinite(annual+dd+worst+positive)) throw Error('现货评测出现非法状态')
  return {ret,annual,dd,lowDD,longest,exposure,peakExposure,minCash,years,worst,positive,orders,limited,charges,exits,win,turnover}
}

/** 筛选只接收前四年的结果。入围门槛优先，随后按回撤、低迷期、收益和成本敏感性综合排序。 */
export function rankSpot(normal,stress,delay) {
  const {annual,dd,years,worst,positive,orders} = normal
  const green = years.filter(v=>v>0).length
  const passed = annual>0 && annual<45 && dd>=-12 && green>=3 && stress>0 && delay>0 && orders>=12
  // 各项均用百分数，年化最多计 25 分。高收益不能无限抵消回撤和某段大亏。
  const score = Math.min(25,annual)+1.25*dd+0.5*Math.min(10,Math.min(...years))
    +0.25*Math.min(20,stress,delay)+0.25*worst+positive/10
  return {passed,score,green}
}

/** 首先完成历史初筛。调用方可传入物理截断后的数据，后两年的任何统计都不参与此处排序。 */
export function shortlist(days,from=start,to=split) {
  return systems.map(system=>{
    const run = options=>runSpot(days,system,from,to,options)
    const train = summarize(run(),from,to)
    train.stress = run({cost:2}).annual
    train.delay = run({delay:1}).annual
    const {id,name,group,rule} = system
    return {id,name,group,rule,train,...rankSpot(train,train.stress,train.delay)}
  }).sort((a,b)=>Number(b.passed)-Number(a.passed)||b.score-a.score||a.id.localeCompare(b.id))
}

const btc = weight=>({decide:({t,first})=>first || new Date(t).getUTCDay()===1 ? {BTC:weight} : null})
const sample = curve=>curve.filter((_,i)=>i%5===0 || i===curve.length-1).map(round)

/** 排除贡献最大的资产时，信号仍可用于判断市场，但禁止持有该币，空出的预算继续保留现金。 */
function dependency(system,pnl,days) {
  const leader = Object.keys(pnl).sort((a,b)=>pnl[b]-pnl[a])[0]
  if (!leader || pnl[leader]<=0) return null
  const without = {decide:ctx=>{
    const target = system.decide(ctx)
    if (target===null) return null
    const next = {...target}
    delete next[leader]
    return next
  }}
  const {annual,dd} = runSpot(days,without,split,end)
  return {leader,annual,dd}
}

/** 验证期和全程分别从现金出发。BTC 同仓位基准使用事后平均敞口，只用于拆分风险来源。 */
export function review(item,days,gate) {
  const system = systems.find(x=>x.id===item.id)
  const replay = options=>runSpot(days,system,split,end,options)
  const result = replay({detail:true})
  const test = summarize(result,split,end)
  test.stress = replay({cost:2}).annual
  test.delay = replay({delay:1}).annual
  const external = runSpot(gate,system,last,end)
  const match = runSpot(days,btc(test.exposure/100),split,end)
  const all = runSpot(days,system,start,end)
  const full = summarize(all,start,end)
  const checked = item.passed && test.years.every(v=>v>0) && test.dd>=-12 && test.annual<45 &&
    test.stress>0 && test.delay>0 && external.ret>0
  return {...item,checked,test,full,gate:external.ret,match:{annual:match.annual,dd:match.dd},
    curve:sample(result.curve),benchmark:sample(match.curve),pnl:result.pnl,without:dependency(system,result.pnl,days),
    recent:result.fills.slice(-10).reverse().map(f=>({...f,t:date(f.t)}))}
}

/** 短历史单独比较轮动、各半组合和 BTC，同样限额且交易成本三倍，不并入长期排名。 */
export function stockReview(days) {
  const pairs = ['MSTRX','NVDAX'].flatMap(s=>[
    stockPair(s),
    {name:s+' 与 BTC 各一半',decide:({t})=>new Date(t).getUTCDay()===1?{BTC:0.1,[s]:0.1}:null}
  ])
  pairs.push({name:'BTC 仓位 20%',decide:({t})=>new Date(t).getUTCDay()===1?{BTC:0.2}:null})
  return pairs.map(system=>{
    const r = runSpot(days,system,last,end,{cost:3})
    const {ret,dd,limited,charges,exposure,orders,pnl} = r
    return {name:system.name,ret,dd,limited,charges,exposure,orders,pnl}
  })
}

/** 额外实验已看过复核期，所有结果单列，不参与初筛。 */
function explore(days,gate) {
  const variants = [21,30,60].flatMap(short=>[60,90,120].filter(long=>long>short).map(long=>{
    const {annual,dd} = runSpot(days,twoWindows(short,long),split,end)
    return {short,long,annual,dd}
  }))
  const full = summarize(runSpot(days,mixedSpot(),start,end),start,end)
  const test = summarize(runSpot(days,mixedSpot(),split,end),split,end)
  test.stress = runSpot(days,mixedSpot(),split,end,{cost:2}).annual
  test.delay = runSpot(days,mixedSpot(),split,end,{delay:1}).annual
  return {variants,full,test,gate:runSpot(gate,mixedSpot(),last,end).ret}
}

/** 物理截掉筛选期之外的行情，并在验证前冻结顺序。低于复核标准的结果原样保留。 */
export function spotStudy(days,gate) {
  // 对齐各自实际起点，避免缺失的长均线在比较时被隐式转换成零。
  for (const [history,t] of [[days,start],[gate,last]]) {
    for (const s of [...pool,'PAXG']) {
      const row = history.get(t-2*day)?.[s]
      if (!(row?.ma100>0 && row.vol60>0 && row.ret90!=null) || s==='BTC' && !row.ma200) throw Error(s+' 预热不足')
    }
  }
  for (const s of ['MSTRX','NVDAX']) {
    if (gate.get(last-day)?.[s]?.ret30==null) throw Error(s+' 股票代币历史不足')
  }
  const train = new Map([...days].filter(([t])=>t<split))
  const ranked = shortlist(train)
  const list = ranked.map(item=>review(item,days,gate))
  const benchmark = runSpot(days,btc(1),split,end)
  // 额外检查每年重选会怎样。只能用当年前的四年，排名未过门槛时下一年完全持有现金。
  const newer = shortlist(new Map([...days].filter(([t])=>t<last)),Date.UTC(2021,11,26),last)
  const walk = [ranked,newer].map(([winner],i)=>{
    const a = i ? last : split, b = i ? end : last
    const choice = winner.passed ? systems.find(r=>r.id===winner.id) : {name:'现金',decide:()=>null}
    const {ret,dd} = runSpot(days,choice,a,b)
    return {name:choice.name,ret,dd}
  })
  return {start,split,last,end,first:ranked[0].id,list,stocks:stockReview(gate),
    btc:{annual:benchmark.annual,dd:benchmark.dd},walk,extra:explore(days,gate),source:'Binance Spot / Gate Spot'}
}

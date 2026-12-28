import { universe } from './assets.mjs'
import { day,runSpot } from './spot-engine.mjs'
import { mixedSpot,twoWindows } from './spot-rules.mjs'
import { start,end,summarize } from './spot-study.mjs'
import { auditSpot } from './spot-audit.mjs'

const recent = Date.UTC(2025,0,1)
const cut = Date.UTC(2026,0,1)
const vol = row=>Math.max(0.1,row.vol20,row.vol60)
const total = values=>values.reduce((a,b)=>a+b,0)

/**
 * 读取上一完整日的信号，返回下一开盘的目标权重。默认参数用于独立模拟。
 * risk 是四个币共享的波动预算，ramp 为拿满单币额度需要的月涨幅。
 * 黄金单独限制目标和波动预算，两条分支可以同时持有，未用额度保留现金。
 */
export function defensive({risk=0.22,ramp=0.15,gold=0.20}={}) {
  if (!(risk>0 && risk<=1 && ramp>=0 && ramp<=1 && gold>=0 && gold<=0.25)) throw Error('防守参数越界')
  return {decide({x}) {
    const b = x.BTC, p = x.PAXG
    for (const s of [...universe,'PAXG']) {
      const r = x[s]
      if (!(r?.ma100>0 && r.c>0 && Number.isFinite(r.ret30) && Number.isFinite(r.vol20) && Number.isFinite(r.vol60))) {
        throw Error(s+' 缺少完整的现货指标')
      }
    }
    if (!(b.ma200>0 && Number.isFinite(b.ret90))) throw Error('BTC 长周期预热不足')
    const w = {}
    if (b.c>b.ma200 && b.ret90>0) {
      for (const s of universe) {
        const r = x[s]
        if (r.c>r.ma100 && r.ret30>0) w[s] = Math.min(0.08,risk/vol(r)/4)
      }
      // 先限总额再随涨幅减仓。弱币让出的预算不能转给其他币。
      const scale = 0.30/Math.max(0.30,total(Object.values(w)))
      for (const s in w) w[s] *= scale*(ramp ? Math.min(1,x[s].ret30/ramp) : 1)
    }
    if (gold && b.c<=b.ma100 && p.c>p.ma100 && p.ret30>0) w.PAXG = Math.min(gold,gold*0.2/vol(p))
    return w
  }}
}

// 仅用早期成绩提出的两套四币对照。保留原先的 18% 风险预算和 15% 单币上限。
function baseline(cross) {
  return {decide({x}) {
    const b = x.BTC
    if (!(b.ma200>0 && b.c>b.ma200 && (cross ? b.ma50>b.ma100 : b.ret90>0))) return {}
    const chosen = universe.filter(s=>x[s].ret30>0 && x[s].ret90>0)
    return Object.fromEntries(chosen.map(s=>[s,Math.min(0.60,0.18/vol(x[s]))/4]))
  }}
}

/** 跨年保留仓位，只在年初归零收益与回撤。近期年化另从 2025 年现金起步。 */
function evaluate(days,make,options={},detail=false) {
  const run = runSpot(days,make(),start,end,{...options,detail:true})
  const yr = auditSpot(days,run,start,end,cut,options.cost)
  const last = runSpot(days,make(),recent,end,options)
  const result = {annual:run.annual,dd:run.dd,recent:last.annual,recentDD:last.dd,ret:yr.ret,yearDD:yr.dd,low:yr.lowDD}
  if (!detail) return result

  const calendar = Array.from({length:6},(_,i)=>{
    const index = year=>(Math.min(Date.UTC(year,0,1),end)-start)/day
    return 100*((100+run.curve[index(2022+i)])/(100+run.curve[index(2021+i)])-1)
  })
  const {years,...full} = summarize(run,start,end)
  // 2021 涨幅很大，另开一份从 2022 年才投入的回放，避免给晚入场者过高预期。
  const since22 = runSpot(days,make(),Date.UTC(2022,0,1),end).annual
  return {...result,full,calendar,year:yr,since22,curve:run.curve}
}

/**
 * 固定参数后做归因、独立起步、成交冲击和邻近参数检验。
 * 这些实验已经参考过 2026 年行情，不进入旧榜单，也不根据结果替换模拟策略。
 */
export function defenseStudy(days,gate) {
  const main = evaluate(days,defensive,{},true)
  const previous = evaluate(days,mixedSpot,{},true)
  const checks = [
    ['双倍成本',defensive,{cost:2}],
    ['延迟一天',defensive,{delay:1}],
    ['双倍成本并延迟',defensive,{cost:2,delay:1}],
    ['不交易 PAXG',()=>defensive({gold:0})],
    ['涨幅转正即用满额度',()=>defensive({ramp:0})],
    ['原双周期上涨',()=>twoWindows(30,90)],
    ['四币 · 大盘动量',()=>baseline(false)],
    ['四币 · 均线确认',()=>baseline(true)]
  ].map(([name,make,opt])=>({name,...evaluate(days,make,opt)}))

  const variants = []
  for (const risk of [0.20,0.22,0.24]) {
    for (const ramp of [0.10,0.15,0.20]) {
      for (const gold of [0.15,0.20,0.25]) {
        const params = {risk,ramp,gold}
        variants.push({...params,...evaluate(days,()=>defensive(params))})
      }
    }
  }
  // 两地都从同样的 100 万现金起步。Gate 只有日线，不能把它的收盘回撤和 4H 直接等同。
  const venues = [days,gate].map(history=>{
    const {ret,dd,limited,orders} = runSpot(history,defensive(),cut,end)
    return {ret,dd,limited,orders}
  })
  return {cut,recent,main,previous,checks,venues,variants}
}

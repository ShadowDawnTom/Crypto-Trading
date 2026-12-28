import { hour } from './assets.mjs'
import { createAccount, equity, step, variants, experiments, strategies } from './engine.mjs'
import { dualIds, prepare } from './dual.mjs'
import { attribution } from './attribution.mjs'
import { basket } from './selection.mjs'

// 先确定待观察的三套，再读取更早的样本。开盘后不按最新输赢改名单。
export const finalists = ['alignedPair','donchian','leaders']
const capital = 1_000_000
const year = 365 * 6
const days = 365 * 24 * hour
const warm = 150

/** 年度实验一律以现金开始。最后一根以收盘市价估值，同时列出结清剩余持仓成本后的收益。 */
export function runSystem(rows,id,stress = false,from = warm) {
  const stride = id === 'multi' ? hour : 4*hour
  if (from < warm || from >= rows.length || rows.at(-1).t + stride > Date.now()) throw Error('年度回测区间无效')
  const ids = id === 'finalists' ? finalists : id === 'previous' ? basket : [id]
  const accounts = ids.map((s,i)=>({
    ...createAccount(s,ids.length===1 ? capital : i===0 ? 333333.34 : 333333.33),guard:!dualIds.includes(s)
  }))
  let net = capital, cash = capital, peak = capital, dd = 0, exposure = 0
  const fills = []
  for (let i=from; i<rows.length; i++) {
    net = 0
    cash = 0
    for (const account of accounts) {
      fills.push(...step(account,rows,i,stress))
      net += equity(account,rows[i])
      cash += account.cash
    }
    peak = Math.max(peak,net)
    dd = Math.min(dd,100*(net/peak-1))
    exposure += 1 - cash/net
  }
  const coins = attribution(fills,accounts,rows.at(-1))
  const exits = coins.reduce((sum,row)=>sum+row.exits,0)
  const wins = coins.reduce((sum,row)=>sum+row.wins,0)
  // 每年重置，不能免费变现跨年仓位。假设平仓只调整收益和回撤，不作为策略平仓计胜率。
  const factor = stress ? 2 : 1
  const settled = cash + (net-cash)*(1-0.0005*factor)*(1-0.001*factor)
  dd = Math.min(dd,100*(settled/peak-1))
  return { ret:100*(settled/capital-1),mark:100*(net/capital-1),dd,wins,exits,
    exposure:100*exposure/(rows.length-from),coins }
}

/** 分年度独立测试。几何均值只覆盖实际测试天数，空档不当盈利，回撤报最差年度内的峰谷。 */
function evaluate(segments,system) {
  const normal = segments.map(b=>runSystem(b,system.id))
  const stressed = segments.map(b=>runSystem(b,system.id,true))
  const exits = normal.reduce((sum,r)=>sum+r.exits,0)
  const wins = normal.reduce((sum,r)=>sum+r.wins,0)
  const compound = runs=>100*(runs.reduce((v,r)=>v*(1+r.ret/100),1)**(1/runs.length)-1)
  const annual = compound(normal)
  const stress = compound(stressed)
  const returns = normal.map(x=>x.ret)
  const dd = Math.min(...normal.map(x=>x.dd))
  const positive = returns.filter(x=>x>0).length
  const worst = Math.min(...returns)
  const passed = annual>0 && stress>0 && positive>=4 && exits>=100
  return { id:system.id,name:system.name,returns,annual,stress,dd,positive,worst,exits,wins,passed,
    win:exits ? wins*100/exits : null, exposure:normal.reduce((sum,r)=>sum+r.exposure,0)/normal.length }
}

/** 入围先看成本、样本量与盈利年份，再比较最差一年和回撤约束下的年化。新样本不改变顺序。 */
export function compareSystems(bars,early,reserve,hourly,audit) {
  const segments = [reserve.slice(0,warm+year), reserve.slice(-warm-year),early,
    bars.slice(0,warm+year),bars.slice(-warm-year)].map(b=>prepare(b))
  const periods = segments.map(b=>({ start:b[warm].t,end:b.at(-1).t+4*hour }))
  for (const [i,p] of periods.entries()) {
    if (p.end-p.start!==days || (i && periods[i-1].end>p.start)) throw Error('年度时间范围错误')
  }
  const list = [...strategies,...experiments,...variants].filter(s=>s.id!=='multi').map(s=>evaluate(segments,s))
  list.sort((a,b)=>Number(b.passed)-Number(a.passed) || b.positive-a.positive || b.worst-a.worst ||
    b.annual/(1-b.dd)-a.annual/(1-a.dd) || b.win-a.win)
  const last = segments.at(-1)
  const daily = prepare(hourly,last)
  if (daily.length!==4*last.length || daily[0].t!==last[0].t) throw Error('小时历史与 4H 不同步')
  // 小时级仅有一年，按同一年度对比，绝不混入五段评选。
  const yearDetail = ['cluster','pullback','multi','leaders',list[0].id].filter((s,i,a)=>a.indexOf(s)===i).map(id=>{
    const one = id==='multi'
    const run = runSystem(one ? daily : last,id,false,one ? warm*4 : warm)
    const name = one ? variants.find(s=>s.id===id).name : list.find(s=>s.id===id).name
    return { id,name,...run,win:run.exits ? run.wins*100/run.exits : null }
  })
  // 阈值只作敏感性分析。提前指定的 1% 版本留在主表，不能用表现最好的一档替换。
  const sensitivity = [0.01,0.02,0.03].flatMap(width=>{
    const alt = width === 0.01 ? segments : segments.map(b=>prepare(b,undefined,width))
    return variants.filter(s=>['cluster','pullback'].includes(s.id)).map(s=>({
      ...(width === 0.01 ? list.find(r=>r.id===s.id) : evaluate(alt,s)),width
    }))
  })
  const groups = [{ id:'finalists',name:'复选组合' },{ id:'previous',name:'上轮组合' }].map(s=>evaluate(segments,s))
  if (audit.length !== year+warm || audit.at(-1).t >= reserve[0].t) throw Error('额外复核期重叠或不完整')
  const separate = prepare(audit)
  const full = prepare(bars)
  // 分币盈亏按最后市价估值，对应 mark。ret 另预扣期末清仓成本。
  const reviews = [...finalists,'finalists','previous'].map(id=>{
    const check = runSystem(separate,id)
    const recent = runSystem(full,id)
    return { id,check:check.ret,checkDD:check.dd,checkStress:runSystem(separate,id,true).ret,
      recent:recent.mark,coins:recent.coins }
  })
  return { list,periods,yearDetail,sensitivity,groups,reviews,finalists,
    audit:{ start:audit[warm].t,end:audit.at(-1).t+4*hour } }
}

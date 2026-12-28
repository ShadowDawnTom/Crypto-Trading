import { day,runSpot } from './spot-engine.mjs'
import { pool } from './spot-rules.mjs'
import { end } from './spot-study.mjs'
import { auditSpot } from './spot-audit.mjs'
import { universe } from './assets.mjs'

const from = Date.UTC(2025,0,1)
const cut = Date.UTC(2026,0,1)
const date = t=>new Date(t).toISOString().slice(0,10)
const sum = values=>values.reduce((a,b)=>a+b,0)
const ratio = (a,b)=>100*((100+b)/(100+a)-1)
const risk = row=>Math.max(0.1,row.vol20,row.vol60)

// 美联储声明原文按发布日列举，单位基点。直到次日 UTC 零点才可用于判断。
export const meetings = [
  [20250129,0],[20250319,0],[20250507,0],[20250618,0],[20250730,0],[20250917,-25],[20251029,-25],[20251210,-25],
  [20260128,0],[20260318,0],[20260429,0],[20260617,0],[20260729,0],[20260916,25],[20261028,0],[20261209,25]
].map(([d,bp])=>({at:Date.UTC(Math.floor(d/10000),Math.floor(d/100)%100-1,d%100)+day,bp,
  url:`https://www.federalreserve.gov/newsevents/pressreleases/monetary${d}a.htm`}))

// 不同家族每组只取一个，避免把同一条趋势换几个周期重复入选。
const rules = [
  ['长线复苏','站上 MA200 且 90 日上涨',b=>b.c>b.ma200 && b.ret90>0],
  ['季度趋势','站上 MA100 且 30 日上涨',b=>b.c>b.ma100 && b.ret30>0],
  ['月季同涨','30、90 日涨幅同时为正',b=>b.ret30>0 && b.ret90>0],
  ['均线斜率','EMA20 高于 EMA50 且收盘高于 EMA20',b=>b.ema20>b.ema50 && b.c>b.ema20],
  ['方向强度','正向 DI 高于负向 DI 且 ADX14 ≥ 20',b=>b.plusDI>b.minusDI && b.adx14>=20],
  ['相对强度','RSI14 ≥ 55 且价格高于 MA50',b=>b.rsi14>=55 && b.c>b.ma50],
  ['通道上沿','收盘位于此前 20 日高低区间上方三分之一',b=>b.c>b.low20+2*(b.high20-b.low20)/3],
  ['资金流确认','CMF20 为正且收盘高于 MA50',b=>b.cmf20>0 && b.c>b.ma50],
  ['动量加速','MACD 高于信号线且 21 日上涨',b=>b.macd>b.signal && b.ret21>0],
  ['量价同步','OBV 高于 20 日均值且 30 日上涨',b=>b.obv>b.obv20 && b.ret30>0],
  ['趋势效率','20 日净涨额超过每日绝对波动之和的 20%',b=>b.eff20>0.2],
  ['市场广度','十二币至少八个高于 MA50 且 BTC 近 21 日上涨',(b,k)=>k>=8 && b.ret21>0],
  ['跌深修复','60 日回撤小于 10% 且收盘高于 MA20',b=>b.dd60>-0.1 && b.c>b.ma20],
  ['短长共振','近 14、60、120 日同时上涨',b=>b.ret14>0 && b.ret60>0 && b.ret120>0],
  ['多项确认','站上 MA100、月涨、RSI14 过 50、广度过半、资金流为正，满足四项',
    (b,k)=>[b.c>b.ma100,b.ret30>0,b.rsi14>50,k>6,b.cmf20>0].filter(Boolean).length>=4]
]

/** 按可用日合并三日标题和最近的利率决议。没有新闻保留中性，缺日拒绝计算。 */
export function eventDays(feed,until=end) {
  const index = new Map(feed.days.map(r=>[r.t,r]))
  const news = new Map()
  for (let t=from;t<=until;t+=day) {
    const rows = [1,2,3].map(i=>index.get(t-i*day))
    if (rows.some(r=>!r || ![r.up,r.down,r.total].every(v=>Number.isSafeInteger(v) && v>=0) || r.up+r.down>r.total)) {
      throw Error('新闻日统计缺失或异常 '+date(t))
    }
    const meeting = meetings.findLast(m=>m.at<=t && t-m.at<30*day)
    const up = sum(rows.map(r=>r.up)), down = sum(rows.map(r=>r.down))
    const bp = meeting?.bp??0
    // 调息只作为一票，和标题信号冲突时相互抵消。未估计市场预期差。
    const score = up-down-Math.sign(bp)
    news.set(t,{up,down,bp,score,meeting:meeting?.at??null})
  }
  return news
}

/** 历史回放与模拟盘只用前一完整日指标及当时可用的消息。 */
export function turnRow(x,news) {
  const breadth = pool.filter(s=>x[s].c>x[s].ma50).length
  const on = rules.map(([, ,fn])=>fn(x.BTC,breadth))
  return {on,breadth,...news}
}

/** 先计算每天开盘前的信息。连续确认按整天计，不能用开盘当天的高低收。 */
function prepare(days,news,until) {
  const signal = new Map()
  for (let t=from;t<=until;t+=day) {
    signal.set(t,turnRow(days.get(t-day),news.get(t)))
  }
  return signal
}

const baskets = ['仅 BTC','四币分仓','低波两币']
const media = ['纯行情','负面回避','正面确认']
const safe = ['弱市现金','弱市黄金']

/**
 * 先判强弱再分配资金。确认期间保持上一方向，中性新闻不给正面确认。
 * 信号开关用于考核方向，组合还需通过每个币的筛选和成交限制。
 */
function plan(signals,cfg,changes,state={active:false,streak:0}) {
  const {family,basket,news,confirm,hedge,size} = cfg
  return {decide({x,t,first}) {
    let {active,streak} = state
    const row = signals.get(t)
    const pass = row.on[family] && (!news || (news===1 ? row.score>=0 : row.score>0))
    streak = pass===active ? 0 : streak+1
    const flip = streak>=confirm
    if (flip) {
      active = pass
      streak = 0
    }
    state.active = active
    state.streak = streak
    const w = {}
    if (active) {
      const ranked = basket===0 ? ['BTC'] : universe.filter(s=>x[s].c>x[s].ma100 && x[s].ret30>0)
      const picks = basket===2 ? ranked.sort((a,b)=>risk(x[a])-risk(x[b])).slice(0,2) : ranked
      const slots = [1,4,2][basket]
      for (const s of picks) w[s] = Math.min(size,0.16/risk(x[s]))/slots
    } else if (hedge) {
      const p = x.PAXG
      if (p.c>p.ma100 && p.ret30>0) w.PAXG = Math.min(size,0.05/risk(p))
    }
    if (changes && (flip || first)) changes.push({t,active,first,w,...row,on:row.on[family]})
    return w
  }}
}

/** 合并分批进出，胜率按单币从首次买入至全部卖出的完整持仓计，期末未平仓不计。 */
function rounds(fills) {
  const ledger = {}
  let closed = 0, wins = 0
  for (const f of fills) {
    const pos = ledger[f.s]??={qty:0,profit:0}
    pos.qty += f.buy ? f.qty : -f.qty
    pos.profit += f.buy ? -f.amount : f.amount
    if (!f.buy && pos.qty*f.price<1e-7) {
      if (pos.profit>0) wins++
      closed++
      delete ledger[f.s]
    }
  }
  return {closed,wins,win:closed ? 100*wins/closed : null}
}

/** 仅在评价时读取之后的行情。初始状态与尚未经过七天的信号不计命中。 */
function direction(days,changes,until) {
  const counts = [{hit:0,n:0},{hit:0,n:0}]
  for (const row of changes) {
    if (row.first || row.t+7*day>until) continue
    row.move = 100*(days.get(row.t+6*day).BTC.c/days.get(row.t).BTC.o-1)
    const c = counts[Number(row.active)]
    c.n++
    if (row.active ? row.move>0 : row.move<0) c.hit++
  }
  const [weak,strong] = counts
  const n = weak.n+strong.n
  return {weak,strong,n,hit:n ? 100*(weak.hit+strong.hit)/n : null}
}

function label(cfg) {
  const {family,basket,news,confirm,hedge,size} = cfg
  const [name,rule] = rules[family]
  return {name,rule,asset:baskets[basket],media:media[news],risk:safe[hedge],confirm,size:size*100}
}

/** 评分只用传入的时段。奖励扣费后收益、回撤控制和有足够观察次数的命中，收益项封顶。 */
function score(r) {
  const accuracy = (r.hit??50)-50
  return Math.min(18,r.annual)+1.5*r.dd+Math.min(1,r.n/24)*accuracy*0.1-0.6*Math.max(0,8-r.closed)
}

function simulate(days,signals,cfg,to) {
  const changes = []
  const run = runSpot(days,plan(signals,cfg,changes),from,to,{detail:true})
  const {annual,dd,ret,orders,exposure} = run
  const row = {cfg,annual,dd,ret,orders,exposure,...direction(days,changes,to),...rounds(run.fills)}
  return {row,run,changes}
}

/** 先单独按 2025 年排一次，后续对照禁止回改这个名单。 */
export function trainTurns(days,feed) {
  const first = new Map([...days].filter(([t])=>t<cut))
  const signals = prepare(first,eventDays(feed,cut),cut)
  const trials = []
  for (let family=0;family<rules.length;family++) for (let basket=0;basket<3;basket++) {
    for (const confirm of [1,3]) for (const hedge of [0,1]) for (const size of [0.20,0.35]) for (const news of [0,1,2]) {
      const cfg = {family,basket,confirm,hedge,size,news}
      const {row} = simulate(first,signals,cfg,cut)
      trials.push({cfg,train:row.annual,rank:score(row)})
    }
  }
  return trials.sort((a,b)=>b.rank-a.rank)
}

// 每种信号只留一名。保留入选顺序，避免先看后一年再给早期名单重新排序。
function distinct(rows) {
  const families = new Set()
  return rows.filter(({cfg})=>{
    if (families.has(cfg.family)) return false
    families.add(cfg.family)
    return true
  }).slice(0,10)
}

/** 选中的规则保留完整曲线与变向时间，额外检查改为纯行情、换新闻门槛和延迟成交。 */
function detail(days,signals,row,feed) {
  const {cfg} = row
  const changes = []
  const system = plan(signals,cfg,changes)
  const run = runSpot(days,system,from,end,{detail:true})
  direction(days,changes,end)
  // 多算最后一个已完成收盘的判断，但没有对应成交日，不能混进曲线或命中率。
  const last = changes.length
  const target = system.decide({t:end,x:days.get(end-day)})
  const current = {active:changes.at(-1).active,since:changes.at(-1).t,target}
  changes.length = last
  const replay = (news,options)=>runSpot(days,plan(signals,{...cfg,news}),from,end,options)
  const variants = media.map((name,i)=>{
    const r = replay(i)
    return {name,annual:r.annual,dd:r.dd}
  })
  for (const point of changes) {
    // 仅展示信号当时已经可用的报道样例，原文地址必须来自固定新闻源。
    const pool = feed.days.filter(d=>d.t>=point.t-3*day && d.t<point.t)
    point.links = ['upUrl','downUrl'].map(k=>pool.findLast(d=>d[k])?.[k]??null)
  }
  return {...row,...label(cfg),current,variants,delay:replay(cfg.news,{delay:1}).annual,
    noGold:runSpot(days,plan(signals,{...cfg,hedge:0}),from,end).annual,
    curve:run.curve,changes:changes.reverse()}
}

/**
 * 先合并各规则的目标再撮合，不把十份收益相加。提高预算只动用闲置现金，
 * 总目标最多 50%，黄金也参与合并和限额，流动性不足时持仓可能暂时偏离目标。
 */
function combinedPlan(parts,budget,limit) {
  const count = parts.length
  return {decide(ctx) {
      const combined = {}
      for (const part of parts) {
        for (const [s,w] of Object.entries(part.decide(ctx))) combined[s] = (combined[s]??0)+w/count
      }
      const scale = Math.min(budget,0.5/Math.max(1e-9,sum(Object.values(combined))))
      for (const s in combined) {
        const r = ctx.x[s]
        combined[s] *= scale
        // 新增预算仅来自现金。比较波动突增时降仓、集中度限制、短期反转时降仓。
        if (limit==='波动上行') combined[s] *= Math.min(1,r.vol60/Math.max(0.1,r.vol20))
        if (limit==='限制集中') combined[s] = Math.min(s==='PAXG'?0.3:0.1,combined[s])
        if (limit==='两周转负' && r.ret14<0) combined[s] *= 0.5
        if (limit==='币仓保守' && s!=='PAXG') combined[s] /= budget
      }
      return combined
  }}
}

/** 将冻结的配置与逐条确认状态推进一天。传入的 states 由调用方保存，每天只更新一次。 */
export function turnOrder(x,t,signal,configs,states,budget,limit) {
  const rows = new Map([[t,signal]])
  const parts = configs.map((cfg,i)=>plan(rows,cfg,null,states[i]))
  return combinedPlan(parts,budget,limit).decide({x,t})
}

/** 每次压力测试从同一份配置新建确认状态。 */
function combine(days,signals,rows,count,budget,limit='常规') {
  const go = options=>{
    const parts = rows.slice(0,count).map(r=>plan(signals,r.cfg))
    return runSpot(days,combinedPlan(parts,budget,limit),from,end,options)
  }
  const run = go({detail:true})
  const {annual,ret,dd,exposure,peakExposure,curve} = run
  const year = auditSpot(days,run,from,end,cut)
  return {count,budget,limit,annual,ret,dd,exposure,peakExposure,curve,...rounds(run.fills),
    pnl:year.pnl,low:year.lowDD,
    prior:curve[(cut-from)/day],year:year.ret,yearDD:year.dd,stress:go({cost:2}).annual,delay:go({delay:1}).annual}
}

/** 只统计多数方向变化。五比五沿用上一次方向，此观察指标不额外触发组合交易。 */
function votes(days,rows) {
  const states = rows.map(r=>new Map(r.changes.map(e=>[e.t,e.active])))
  const on = rows.map(()=>false)
  let active = false
  const changes = []
  for (let t=from;t<end;t+=day) {
    states.forEach((line,i)=>{ if (line.has(t)) on[i] = line.get(t) })
    const count = on.filter(Boolean).length
    const next = count===5 ? active : count>5
    if (next!==active || t===from) changes.push({t,active:next,first:t===from})
    active = next
  }
  const count = rows.filter(r=>r.current.active).length
  return {count,...direction(days,changes,end),last:changes.at(-1)}
}

/** 两份名单共享成交口径。第一份只按 2025 排序，第二份明确使用两年结果，属于事后探索。 */
export function turnStudy(days,feed) {
  const trials = trainTurns(days,feed)
  const locked = distinct(trials)
  const signals = prepare(days,eventDays(feed),end)
  const all = trials.map(({cfg,train})=>{
    const {row,run} = simulate(days,signals,cfg,end)
    const yr = auditSpot(days,run,from,end,cut)
    const prior = run.curve[(cut-from)/day]
    const stress = runSpot(days,plan(signals,cfg),from,end,{cost:2}).annual
    const year = ratio(prior,run.ret)
    // 在完整样本中先看分年与回撤门槛，再看综合得分。达不到门槛的如实标注。
    const passed = prior>0 && year>0 && yr.dd>=-3 && row.dd>=-8 && stress>0 && row.closed>=8 && row.n>=12
    return {...row,train,prior,year,yearDD:yr.dd,stress,passed,
      score:score(row)+Math.min(year,prior,15)+0.4*Math.min(stress,15)+yr.dd}
  })
  const frozen = locked.map(a=>all.find(r=>r.cfg===a.cfg))
  const selected = distinct([...all].sort((a,b)=>Number(b.passed)-Number(a.passed)||b.score-a.score))
  // 对同样的价格和仓位配置成对比较，不能只展示对新闻最有利的一组。
  const key = ({family,basket,confirm,hedge,size})=>[family,basket,confirm,hedge,size].join('/')
  const base = new Map(all.filter(r=>!r.cfg.news).map(r=>[key(r.cfg),r]))
  const effects = [1,2].map(i=>{
    const rows = all.filter(r=>r.cfg.news===i)
    const diff = rows.map(r=>r.annual-base.get(key(r.cfg)).annual).sort((a,b)=>a-b)
    return {name:media[i],count:diff.length,better:diff.filter(d=>d>0).length,safer:rows.filter(r=>r.dd>base.get(key(r.cfg)).dd).length,
      median:(diff[diff.length/2-1]+diff[diff.length/2])/2}
  })
  const active = [...new Set([...selected,...frozen])]
  const list = active.map(r=>detail(days,signals,r,feed))
  const rank = rows=>rows.map(r=>active.indexOf(r))
  const mix = rows=>[10,3].flatMap(n=>[
    ...[1,1.25,1.5].map(b=>combine(days,signals,rows,n,b)),
    ...['波动上行','限制集中','两周转负','币仓保守'].map(limit=>combine(days,signals,rows,n,1.5,limit))
  ])
  const mixes = {selected:mix(selected),frozen:mix(frozen)}
  const consensus = {selected:votes(days,rank(selected).map(i=>list[i])),frozen:votes(days,rank(frozen).map(i=>list[i]))}
  // 方向命中与交易获利分别设门槛，减少个别转折或一两次平仓造成的高胜率假象。
  const accurate = all.filter(r=>r.passed && r.n>=20 && r.closed>=20 && r.hit>=55 && r.win>=55)
    .sort((a,b)=>b.annual-a.annual)
  const precision = accurate.length ? {
    count:accurate.length,rule:detail(days,signals,accurate[0],feed),
    budgets:[1,1.25,1.5].flatMap(b=>['常规','波动上行'].map(limit=>combine(days,signals,accurate,1,b,limit)))
  } : null
  const summary = rows=>rows.map(r=>[r.cfg.family,r.cfg.basket,r.cfg.confirm,r.cfg.hedge,r.cfg.size,r.cfg.news,
    r.annual,r.dd,r.prior,r.year,r.yearDD,r.stress,r.hit,r.n,r.win,r.closed,r.passed])
  const current = feed.days.filter(r=>r.t>=from)
  const btc = Array.from({length:(end-from)/day},(_,i)=>days.get(from+i*day).BTC.o)
  btc.push(days.get(end-day).BTC.c)
  return {from,cut,end,btc,meetings,latest:signals.get(end),list,mixes,consensus,precision,selected:rank(selected),frozen:rank(frozen),
    covered:sum(current.map(r=>r.total)),empty:current.filter(r=>!r.total).length,
    assets:baskets,headings:rules.map(r=>r[0]),media,safe,effects,source:feed.source,articles:feed.published-feed.excluded,
    moved:feed.moved,excluded:feed.excluded,passed:all.filter(r=>r.passed).length,trials:summary(all)}
}

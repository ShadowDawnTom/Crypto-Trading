import { hour, universe } from './assets.mjs'
import { moving } from './indicators.mjs'

const step = 4*hour
const day = 24*hour
const week = 7*day
const capital = 1_000_000
const monday = 4*day // 1970-01-05 是周一，所有开收盘用 UTC。
const opening = (t,span) => t - (t + (span===week ? week-monday : 0))%span

/** 按 UTC 开盘时间合成日线或周线。首尾不足一个周期时略过，中间缺口会使信号失真，必须报错。 */
export function aggregate(bars,weekly) {
  const span = weekly ? week : day
  const result = []
  let row
  for (const [i,[t,o,h,l,c]] of bars.entries()) {
    if (t%step!==0 || t!==bars[0][0]+i*step) throw Error('合约时间轴有缺口')
    if (![o,h,l,c].every(v=>Number.isFinite(v)&&v>0) || l>Math.min(o,c) || h<Math.max(o,c)) throw Error('合约价格无效')
    if (opening(t,span)===t) row = [t,o,h,l,c]
    if (!row) continue
    row[2] = Math.max(h,row[2])
    row[3] = Math.min(l,row[3])
    row[4] = c
    if (t+step===row[0]+span) result.push(row)
  }
  return result
}

/** 只看当时已收盘的数据。六线相对宽度与过去 90 日或 26 周比较，另设 3 倍真实波幅上限。 */
function frames(bars,weekly) {
  const result = moving(bars.map(row=>row[4]))
  if (!result) throw Error('六线预热不足')
  const lookback = weekly ? 26 : 90
  const widths = []
  let atr
  return bars.map(([t,,h,l,close],i)=>{
    const prev = bars[i-1]?.[4] ?? close
    const tr = Math.max(h,prev)-Math.min(l,prev)
    atr = i<14 ? ((atr||0)*i+tr)/(i+1) : (atr*13+tr)/14
    const values = result.lines.map(line=>line.values[i])
    const ma = values[0]
    if (values.includes(null)) return {t,close,ma}
    const top = Math.max(...values), bottom = Math.min(...values)
    const width = (top-bottom)/close
    const prior = widths.slice(-lookback).sort((a,b)=>a-b)
    const dense = prior.length===lookback && width<=prior[Math.ceil(lookback/4)-1] && top-bottom<=3*atr
    widths.push(width)
    return {t,close,ma,top,bottom,atr,dense,fixed:width<=0.03}
  })
}

/**
 * 用突破前连续三根的六线边界定方向。返回按下一次开盘时间索引的信号。
 * 周线过滤只读当时已经结束的上一整周；二次确认多等一天，也不能按首次突破价成交。
 */
function signals(rows,weeks,config) {
  const {weekly,filter,confirm,fixed} = config
  const span = weekly ? week : day
  const cues = new Map()
  for (let i=3;i<rows.length;i++) {
    const zone = rows.slice(i-3,i)
    if (!zone.every(x=>fixed ? x.fixed : x.dense)) continue
    const top = Math.max(...zone.map(x=>x.top))
    const bottom = Math.min(...zone.map(x=>x.bottom))
    const f = rows[i], prev = rows[i-1]
    const side = prev.close<=top && f.close>Math.max(top,f.top) && f.ma>prev.ma ? 1
      : prev.close>=bottom && f.close<Math.min(bottom,f.bottom) && f.ma<prev.ma ? -1 : 0
    if (!side) continue
    const final = confirm ? rows[i+1] : f
    if (!final || (side===1 ? final.close<=Math.max(top,final.top) : final.close>=Math.min(bottom,final.bottom))) continue
    const t = final.t+span
    const prior = weeks.get(opening(t,week)-week)
    if (filter && (!prior?.ma || side*(prior.close-prior.ma)<=0)) continue
    cues.set(t,{side,top,bottom,atr:final.atr})
  }
  return cues
}

/** 从交易所标准化历史建立时间索引，所有方案复用相同 K 线。费率缺失不能当成零。 */
export function prepareSwing(history) {
  const {start,end,series,fundingStart} = history
  const market = {}
  for (const s of universe) {
    const {bars,fees} = series[s]
    if (bars[0][0]!==start || bars.at(-1)[0]+step!==end) throw Error(s+' 合约样本不完整')
    const daily = aggregate(bars,false)
    const weekly = aggregate(bars,true)
    const weeks = frames(weekly,true)
    const rates = new Map()
    let prev = fundingStart-8*hour
    for (const [t,interval,rate] of fees) {
      const change = s==='SOL' && t===Date.UTC(2022,10,10,4)
      if (t!==prev+(change?4:interval)*hour || ![2,4,8].includes(interval) || !Number.isFinite(rate)) throw Error(s+' 资金费不连续')
      rates.set(t,rate)
      prev = t
    }
    if (prev!==end-8*hour) throw Error(s+' 资金费历史不足')
    market[s] = {bars,rates,daily,weekly,days:frames(daily,false),weeks,byWeek:new Map(weeks.map(w=>[w.t,w]))}
  }
  return {start,end,fundingStart,market}
}

/** 按下一根开盘拟定多空计划。放宽止损时相应减仓，不追加风险。价格回到密集带或空头目标不可达时放弃。 */
export function plan(cue,open,equity,buffered=true,cost=1) {
  const {side,top,bottom,atr} = cue
  if (![1,-1].includes(side) || !(top>=bottom && bottom>0 && atr>=0 && open>0 && equity>0)) throw Error('交易计划参数异常')
  if (side===1 ? open<=top : open>=bottom) return null
  const entry = open*(1+side*0.0005*cost)
  const edge = side===1 ? bottom : top
  const distance = Math.max(Math.abs(entry-edge)+(buffered?0.5*atr:0),buffered?1.5*atr:0)
  const stop = entry-side*distance, target = entry+side*3*distance
  if (stop<=0 || target<=0 || distance<=0) return null
  const qty = Math.min(equity*0.005/distance,equity*0.075/entry)
  return {side,entry,stop,target,qty}
}

/** 用 4H 检查固定保护价。跳空止损按开盘价，跳空止盈按原目标。根内先后不明时先算止损。 */
export function hit({side,stop,target},[,open,high,low]) {
  if (side*(open-stop)<=0) return {reason:'stop',price:open}
  if (side*(open-target)>=0) return {reason:'target',price:target}
  if (side===1 ? low<=stop : high>=stop) return {reason:'stop',price:stop}
  if (side===1 ? high>=target : low<=target) return {reason:'target',price:target}
  return null
}

/** 成交和平仓估值均计双边费用。end 表示期末按市价结清，仅为净值可比，不能计入策略胜率。 */
function settle(p,price,reason,t,cost) {
  const exit = price*(1-p.side*0.0005*cost)
  const fees = p.fees+exit*p.qty*0.001*cost
  const pnl = p.side*p.qty*(exit-p.entry)+p.funding-fees
  return {...p,exit,reason,to:t,fees,pnl,r:pnl/(p.qty*Math.abs(p.entry-p.stop))}
}

/** 空仓开始逐根回放 USDT 线性永续。已结清损益直接累计，未平仓逐笔按市价估值，避免重复扣费。 */
export function runSwing(prepared,config,from,to=prepared.end,cost=1) {
  const {market,start,end,fundingStart} = prepared
  if (!(from>=fundingStart && from<to && to<=end) || from%day || to%day || !(cost>0)) throw Error('多空回测范围异常')
  const cues = {}
  for (const s of universe) {
    const m = market[s]
    cues[s] = signals(config.weekly?m.weeks:m.days,m.byWeek,config)
  }
  const positions = new Map()
  const trades = [], curve = [0]
  let cash = capital, net = cash, peak = cash, dd = 0, skipped = 0, streak = 0
  for (let t=from;t<to;t+=step) {
    const i = (t-start)/step
    let equity = cash, gross = 0
    // 结算先于本根开仓。档案只提供费率，名义价值用该时刻合约开盘价近似标记价。
    for (const [s,p] of positions) {
      const open = market[s].bars[i][1]
      gross += p.qty*open
      p.funding -= p.side*p.qty*open*(market[s].rates.get(t)??0)
      equity += p.side*p.qty*(open-p.entry)+p.funding-p.fees
    }
    // 同一时点先统一算仓，不能拿本根高低点触发的平仓资金给其他币在开盘时使用。
    const orders = []
    for (const s of universe) {
      const cue = cues[s].get(t)
      if (!cue || positions.has(s)) continue
      const p = plan(cue,market[s].bars[i][1],equity,config.buffered,cost)
      if (!p) { skipped++; continue }
      // 连亏只影响下一根起的新仓。已有保护位和持仓量都不追溯调整。
      const reduced = !!config.reduce && streak>=3
      if (reduced) p.qty /= 2
      orders.push({...p,s,from:t,top:cue.top,bottom:cue.bottom,funding:0,reduced})
    }
    const demand = orders.reduce((sum,p)=>sum+p.entry*p.qty,0)
    const scale = demand ? Math.min(1,Math.max(0,0.30*equity-gross)/demand) : 0
    for (const p of orders) {
      if (!scale) { skipped++; continue }
      p.qty *= scale
      p.fees = p.qty*p.entry*0.001*cost
      positions.set(p.s,p)
    }
    let unrealized = 0
    for (const [s,p] of positions) {
      const bar = market[s].bars[i]
      const trigger = hit(p,bar)
      // SOL 曾每两小时结算。只有根内离场先后不明时，对中途结算只扣支出、不计收入。
      const mid = -p.side*p.qty*bar[1]*(market[s].rates.get(t+2*hour)??0)
      if (!trigger || mid<0) p.funding += mid
      if (trigger || t+step===to) {
        const trade = settle(p,trigger?.price??bar[4],trigger?.reason??'end',t+step,cost)
        if (trigger) streak = trade.pnl<0 ? streak+1 : 0
        cash += trade.pnl
        trades.push(trade)
        positions.delete(s)
      } else unrealized += p.side*p.qty*(bar[4]-p.entry)+p.funding-p.fees
    }
    net = cash+unrealized
    peak = Math.max(peak,net)
    dd = Math.min(dd,100*(net/peak-1))
    if ((t+step)%day===0) curve.push(100*(net/capital-1))
  }
  const ret = 100*(net/capital-1)
  const annual = 100*((net/capital)**(365*day/(to-from))-1)
  return {from,to,net,ret,annual,dd,curve,trades,skipped}
}

import { features } from './spot-features.mjs'

export const day = 86400000
const capital = 1_000_000

/** 把现货原始报价按 UTC 自然日整理。上市不足一天的残段不用，内部缺口直接拒绝。 */
export function spotDays({venue,end,series}) {
  const days = new Map()
  const n = venue==='binance'?6:1
  for (const [s,rows] of Object.entries(series)) {
    const start = rows.findIndex(r=>r[0]%day===0)
    if (start<0 || rows.length-start!==(end-rows[start][0])/day*n) throw Error(s+' 缺少现货历史')
    const bars = [], marks = []
    for (let i=start;i<rows.length;i+=n) {
      const block = rows.slice(i,i+n)
      if (block.some(([t],j)=>t!==rows[start][0]+(i-start+j)*day/n)) throw Error(s+' 现货时间错位')
      // 样本预检时拒绝无成交报价。禁止根据当天收盘后才知道的成交额决定当天开盘能否交易。
      if (block.some(row=>!(row[5]>0))) throw Error(s+' 存在零成交时段')
      const [t,o] = block[0]
      bars.push([t,o,Math.max(...block.map(r=>r[2])),Math.min(...block.map(r=>r[3])),block.at(-1)[4],
        block.reduce((sum,r)=>sum+r[5],0)])
      marks.push(block.map(r=>[r[4],r[3]]))
    }
    for (const [i,row] of features(bars).entries()) {
      if (!days.has(row.t)) days.set(row.t,{})
      days.get(row.t)[s] = {...row,marks:marks[i]}
    }
  }
  return days
}

/** 目标为非负净值权重。策略和成交层分别限制投入，任何负权重或融资要求均视为错误。 */
export function checkWeights(weights) {
  if (!weights || typeof weights!=='object' || Array.isArray(weights)) throw Error('目标仓位格式异常')
  let gross = 0
  for (const w of Object.values(weights)) {
    if (!Number.isFinite(w) || w<0 || w>1) throw Error('现货权重越界')
    gross += w
  }
  if (gross>1+1e-12) throw Error('目标仓位超过本金')
  return weights
}

/**
 * 以 100 万 USDT 从空仓开始，回放 [from,to)。仅传给策略已经结束的日线。
 * 先卖再买，受现金与历史成交额双重限制；曲线含最后结清，回撤记录每个可用的收盘。
 */
export function runSpot(days,system,from,to,{cost=1,delay=0,detail=false}={}) {
  if (!(to>from && to<=Date.now()) || from%day || to%day || ![0,1].includes(delay) || !(cost>0 && cost<=10)) throw Error('现货回测参数异常')
  const fee = 0.001*cost, slip = 0.0005*cost
  const sellPrice = p=>p*(1-slip)*(1-fee)
  const pos = {}, pnl = {}, curve = [0], fills = []
  let cash = capital, minCash = cash, net = cash, peak = cash, dd = 0, lowDD = 0
  let peakExposure = 0, exposure = 0, turnover = 0, charges = 0, orders = 0, limited = 0
  let underwater = 0, longest = 0, pending = null, delayed = null, profitable = 0, exits = 0
  const tally = (s,v) => { pnl[s] = (pnl[s]??0)+v }
  for (let t=from;t<to;t+=day) {
    const today = days.get(t), x = days.get(t-day), y = days.get(t-2*day)
    if (!today || !x || !y) throw Error('样本日期缺失 '+t)
    const ages = Object.fromEntries(Object.entries(pos).map(([s,p])=>[s,(t-p.since)/day]))
    // 额外延迟测试保存整条指令，不把未来的报价或持仓传给较早的信号。
    const signal = system.decide({t,x,y,ages,dd:net/peak-1,first:t===from})
    if (signal!==null) checkWeights(signal)
    const target = delay ? delayed : signal
    delayed = signal
    if (target!==null) pending = target
    if (pending) {
      const symbols = [...new Set([...Object.keys(pos),...Object.keys(pending)])]
      let equity = cash
      for (const s of symbols) {
        if (!(today[s]?.o>0 && x[s]?.v20>0)) throw Error('缺少开盘价或历史成交额 '+s+' '+t)
        equity += (pos[s]?.qty??0)*today[s].o
      }
      let incomplete = false
      const buys = []
      for (const s of symbols) {
        const {o} = today[s]
        const value = (pos[s]?.qty??0)*o
        const want = equity*(pending[s]??0)
        const diff = want-value
        // 小于净值 0.5% 的同向微调不交易，开仓与清仓不受该阈值影响。
        if (want>0 && value>0 && Math.abs(diff)<equity*0.005 || Math.abs(diff)<1e-8) continue
        const amount = Math.min(Math.abs(diff),x[s].v20*0.01)
        if (amount<Math.abs(diff)) { incomplete = true; limited++ }
        if (diff>0) { buys.push({s,amount}); continue }
        const p = pos[s]
        const qty = Math.min(p.qty,amount/o)
        const out = qty*sellPrice(o)
        const spent = p.basis*qty/p.qty
        p.basis -= spent
        p.qty -= qty
        cash += out
        tally(s,out)
        turnover += qty*o
        charges += qty*o-out
        orders++
        exits++
        if (out>spent) profitable++
        if (detail) fills.push({s,t,buy:false,qty,price:o*(1-slip),amount:out})
        if (p.qty*o<1e-7) delete pos[s]
      }
      // 旧仓因流动性不足没卖完时先扣掉残余市值，不能拿计划保留的现金垫付新仓。
      const invested = Object.entries(pos).reduce((sum,[s,p])=>sum+p.qty*today[s].o,0)
      const budget = Math.max(0,equity*Object.values(pending).reduce((a,b)=>a+b,0)-invested)
      const total = buys.reduce((sum,b)=>sum+b.amount,0)
      const scale = total>0 ? Math.min(1,budget/total,cash/(total*(1+slip)*(1+fee))) : 0
      for (const {s,amount} of buys) {
        const value = amount*scale
        const spent = Math.min(cash,value*(1+slip)*(1+fee))
        if (spent<1e-8) continue
        const qty = spent/((1+slip)*(1+fee)*today[s].o)
        const p = pos[s]??={qty:0,basis:0,since:t}
        p.qty += qty
        p.basis += spent
        cash -= spent
        tally(s,-spent)
        turnover += qty*today[s].o
        charges += spent-qty*today[s].o
        orders++
        if (detail) fills.push({s,t,buy:true,qty,price:today[s].o*(1+slip),amount:spent})
      }
      if (!incomplete) pending = null
    }
    minCash = Math.min(minCash,cash)
    const held = Object.entries(pos)
    const ticks = held.length ? today[held[0][0]].marks?.length??1 : 1
    for (let k=0;k<ticks;k++) {
      let market = 0, low = cash
      for (const [s,p] of held) {
        const r = today[s]
        market += p.qty*(r.marks?.[k][0]??r.c)
        low += p.qty*(r.marks?.[k][1]??r.l)
      }
      net = cash+market
      if (!(cash>=0 && net>0 && net>=cash && Number.isFinite(net))) throw Error('现货余额异常')
      peakExposure = Math.max(peakExposure,100*market/net)
      // 把各币同一根的最低点同时估值，只作压力情景，真实触底时刻可能不同。
      lowDD = Math.min(lowDD,100*(low/peak-1))
      peak = Math.max(peak,net)
      dd = Math.min(dd,100*(net/peak-1))
    }
    exposure += 100*(1-cash/net)
    // 期末按含费卖价估值，不把假设清仓计为主动卖出。
    if (t+day===to) {
      net = cash
      for (const [s,p] of held) {
        const out = p.qty*sellPrice(today[s].c)
        net += out
        charges += p.qty*today[s].c-out
        tally(s,out)
      }
      dd = Math.min(dd,100*(net/peak-1))
    }
    underwater = net<peak-1e-6 ? underwater+1 : 0
    longest = Math.max(longest,underwater)
    curve.push(100*(net/capital-1))
  }
  if (Math.abs(net-capital-Object.values(pnl).reduce((a,b)=>a+b,0))>1e-5) throw Error('现货净值对账失败')
  const annual = 100*((net/capital)**(365*day/(to-from))-1)
  return {net,ret:curve.at(-1),annual,dd,lowDD:Math.min(dd,lowDD),longest,exposure:exposure/(curve.length-1),peakExposure,minCash,
    turnover:turnover/capital,orders,limited,charges,exits,win:exits ? 100*profitable/exits : null,curve,pnl,fills}
}

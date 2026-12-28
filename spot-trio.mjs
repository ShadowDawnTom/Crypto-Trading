import { day,spotDays,checkWeights } from './spot-engine.mjs'
import { eventDays,turnRow,turnOrder } from './spot-turns.mjs'
import { universe } from './assets.mjs'

export const traded = [...universe,'PAXG']
const total = a=>a.reduce((v,n)=>v+n,0)
const capital = 1_000_000
const fee = 0.001, slip = 0.0005
const midnight = t=>Math.floor(t/day)*day

/** 三个独立名额按同段年化排列，同一类策略只取一个符合回撤要求的配置。 */
function choices(q) {
  const selected = q.selected.map(i=>q.list[i])
  const valid = r=>r.prior>0 && r.year>0 && r.yearDD>=-3 && r.dd>=-8 && r.stress>0 && r.delay>0
  const best = rows=>rows.filter(valid).sort((a,b)=>b.annual-a.annual)[0]
  const single = best(selected.filter(r=>r.passed))
  const group = best(q.mixes.selected)
  const accuracy = best(q.precision.budgets)
  if (!single || !group || !accuracy) throw Error('三组回测未满足启动条件')
  return [
    ['效率四币',accuracy,[q.precision.rule]],
    ['多规则组合',group,selected.slice(0,group.count)],
    [single.name,single,[single]]
  ].sort((a,b)=>b[1].annual-a[1].annual).map(([name,r,rows],i)=>{
    // 本金按分分配，最后一份收下除不尽的一分。
    const seed = i===2 ? 333333.34 : 333333.33
    return {name,seed,cash:seed,peak:seed,net:seed,dd:0,fees:0,orders:0,won:0,closed:0,
      pos:{},target:{},fills:[],states:rows.map(()=>({active:false,streak:0})),configs:rows.map(row=>row.cfg),
      budget:r.budget??1,limit:r.limit??'常规',history:{annual:r.annual,dd:r.dd,win:r.win,yearDD:r.yearDD}}
  })
}

/**
 * 只从历史延续信号确认进度。此前的价格、仓位、交易收益一概不计入新账户。
 * 从完整市场样本预热保证连续三日的规则不会在每次重启时重置。
 */
export function startTrio(q,raw,feed,now) {
  if (raw.end!==q.end || q.end>midnight(now)) throw Error('样本日期不匹配')
  const days = spotDays(raw)
  const news = eventDays(feed,q.end)
  const accounts = choices(q)
  for (let t=q.from;t<q.end;t+=day) {
    const x = days.get(t-day)
    const signal = turnRow(x,news.get(t))
    for (const a of accounts) turnOrder(x,t,signal,a.configs,a.states,a.budget,a.limit)
  }
  const book = {version:1,started:now,at:0,capital,peak:capital,dd:0,net:capital,accounts,
    decided:q.end-day,signals:[],days:[],missed:0}
  return {book,x:days.get(q.end-day),news:news.get(q.end)}
}

/** 将当前可见的三日媒体计数及官方决议汇总，禁止用未收盘日补昨日。 */
export function liveScore(feed,t) {
  if (!feed?.ok || !Number.isSafeInteger(feed.at) || feed.at<t-day || feed.at>=t+day) throw Error('消息快照不可用')
  const rows = [1,2,3].map(n=>feed.days.find(d=>d.t===t-n*day))
  if (rows.some(r=>!r || ![r.up,r.down,r.total].every(n=>Number.isSafeInteger(n) && n>=0) || r.up+r.down>r.total)) {
    throw Error('标题计数不完整')
  }
  if (feed.fed && (!Number.isSafeInteger(feed.fed.at) || feed.fed.at>t)) throw Error('不能提前应用新决议')
  const up = total(rows.map(r=>r.up)), down = total(rows.map(r=>r.down))
  const bp = feed.fed && t-feed.fed.at<30*day ? feed.fed.bp : 0
  if (!Number.isFinite(bp)) throw Error('利率决议异常')
  return {up,down,bp,score:up-down-Math.sign(bp),at:feed.at,articles:total(rows.map(r=>r.total))}
}

const value = (a,prices)=>a.cash+total(Object.entries(a.pos).map(([s,p])=>p.qty*prices[s]))

/** 卖出不得超过实持，买入包含全部成本。部分减仓积累现金流，全部卖完才计一次胜负。 */
function fill(a,s,change,prices,at) {
  const buy = change>0
  const market = prices[s]
  const price = market*(buy?1+slip:1-slip)
  const pos = a.pos[s]??{qty:0,flow:0}
  const qty = buy ? Math.min(change/market,a.cash/(price*(1+fee))) : Math.min(-change/market,pos.qty)
  if (qty*market<1e-7) return
  const amount = qty*price*(buy?1+fee:1-fee)
  const flow = buy ? -amount : amount
  a.cash += flow
  a.fees += Math.abs(amount-qty*market)
  pos.qty += buy ? qty : -qty
  pos.flow += flow
  if (pos.qty*market<1e-7) {
    a.closed++
    if (pos.flow>0) a.won++
    delete a.pos[s]
  } else a.pos[s] = pos
  a.fills.push({at,s,buy,price,qty,amount})
  a.orders++
  if (a.cash<0 || pos.qty<0) throw Error('模拟资金或数量不足')
}

/** 同币的成交额上限由三份账户共同遵守，同方向和相反方向的交易均占额度。 */
function rebalance(accounts,x,prices,at) {
  const changes = accounts.map(a=>{
    const net = value(a,prices)
    return traded.map(s=>{
      const had = (a.pos[s]?.qty??0)*prices[s]
      const want = net*(a.target[s]??0)
      return had>0 && want>0 && Math.abs(want-had)<0.005*net ? 0 : want-had
    })
  })
  for (const [j,s] of traded.entries()) {
    const amount = total(changes.map(row=>Math.abs(row[j])))
    if (!amount) continue
    if (!(x[s]?.v20>0)) throw Error(s+' 缺成交额')
    const scale = Math.min(1,0.01*x[s].v20/amount)
    for (const row of changes) row[j] *= scale
  }
  for (const [i,a] of accounts.entries()) {
    const diff = changes[i]
    const budget = value(a,prices)*total(Object.values(a.target))
    traded.forEach((s,j)=>{ if (diff[j]<0) fill(a,s,diff[j],prices,at) })
    // 先扣除卖不掉的旧仓，避免拿现金重复配置。
    const available = Math.max(0,Math.min(budget-(value(a,prices)-a.cash),a.cash/(1+fee)/(1+slip)))
    const scale = Math.min(1,available/Math.max(1e-8,total(diff.filter(n=>n>0))))
    traded.forEach((s,j)=>{ if (diff[j]>0) fill(a,s,diff[j]*scale,prices,at) })
  }
}

function mark(row,net) {
  if (!(net>0 && Number.isFinite(net))) throw Error('模拟权益异常')
  row.net = net
  row.peak = Math.max(row.peak,net)
  row.dd = Math.min(row.dd,100*(net/row.peak-1))
}

/**
 * 只用本次真实获取的五币报价成交。日内只盯市，决策缺资料时不换仓。
 * 离线跨日不能按已知的历史价格补单，重置中断的连续确认并记录遗漏天数。
 */
export function updateTrio(previous,{at,prices,x,news}) {
  if (!Number.isSafeInteger(at) || at<previous.started || at<=previous.at ||
      traded.some(s=>!(prices[s]>0 && Number.isFinite(prices[s])))) throw Error('报价时间或价格异常')
  const book = structuredClone(previous)
  const t = midnight(at)
  if (book.decided<t && news && x) {
    if (news.at>at || !Number.isFinite(news.score) || Object.values(x).some(r=>r.t!==t-day)) throw Error('决策时点错误')
    const signal = turnRow(x,news)
    const missed = (t-book.decided)/day-1
    book.missed += missed
    for (const a of book.accounts) {
      if (missed) for (const state of a.states) state.streak = 0
      a.target = checkWeights(turnOrder(x,t,signal,a.configs,a.states,a.budget,a.limit))
      if (total(Object.values(a.target))>0.500000001) throw Error('超过现货资金预算')
    }
    rebalance(book.accounts,x,prices,at)
    book.decided = t
    book.signals.push({at,day:t,news,breadth:signal.breadth,targets:book.accounts.map(a=>a.target)})
  }
  for (const a of book.accounts) mark(a,value(a,prices))
  mark(book,total(book.accounts.map(a=>a.net)))
  const daily = {t,net:book.net,values:book.accounts.map(a=>a.net)}
  if (book.days.at(-1)?.t===t) book.days.pop()
  book.days.push(daily)
  book.at = at
  book.prices = prices
  return book
}

/** 只发送近 14 日、最近成交和净值摘要。原始确认状态及完整账本保留在服务端。 */
export function trioView(book) {
  const {started,at,capital,net,dd,missed,signals,days,prices,decided} = book
  const accounts = book.accounts.map(a=>{
    const {name,seed,net,cash,dd,closed,won,fees,orders,target,history,states} = a
    return {name,seed,net,cash,dd,closed,won,fees,orders,target,history,active:states.filter(r=>r.active).length,count:states.length,
      held:Object.fromEntries(Object.entries(a.pos).map(([s,p])=>[s,p.qty*prices[s]/net])),
      fills:a.fills.slice(-6).reverse()}
  })
  return {started,at,capital,net,dd,missed,decided,accounts,signal:signals.at(-1),days:days.slice(-14)}
}

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { day,spotDays,runSpot } from './spot-engine.mjs'
import { auditSpot } from './spot-audit.mjs'
import { eventDays,trainTurns } from './spot-turns.mjs'
import { spotView } from './spot-view.mjs'

const load = async file=>JSON.parse(await readFile(new URL(file,import.meta.url),'utf8'))
const report = await load('spot-report.json')
const feed = await load('spot-headlines.json')
const days = spotDays(await load('spot-binance.json'))
const q = report.turns
const near = (v,w)=>assert.ok(Math.abs(v-w)<1e-4,`${v} ≠ ${w}`)

test('独立重建四币趋势效率候选，复核消息延迟和黄金依赖',()=>{
  const events = eventDays(feed)
  // 独立按说明里的固定参数生成权重，不调用排名或组合函数，防止复用同一处错误。
  function replay({lag=0,gold=true,news=true}={}) {
    let active = false, streak = 0
    const run = runSpot(days,{decide({x,t}) {
      const valid = x.BTC.eff20>0.2 && (!news || (events.get(t-lag*day)?.score??0)>=0)
      streak = valid===active ? 0 : streak+1
      if (streak===3) { active = valid; streak = 0 }
      const w = {}
      const symbols = active ? ['BTC','ETH','SOL','BNB'] : gold ? ['PAXG'] : []
      for (const s of symbols) {
        const r = x[s]
        if (r.c<=r.ma100 || r.ret30<=0) continue
        const weight = (active?0.16:0.05)/Math.max(0.1,r.vol60,r.vol20)
        w[s] = Math.min(0.35,weight)/(active?4:1)
      }
      const total = Object.values(w).reduce((a,b)=>a+b,0)
      for (const s in w) w[s] *= Math.min(1.5,0.50/total)*Math.min(1,x[s].vol60/Math.max(0.1,x[s].vol20))
      return w
    }},q.from,q.end,{detail:true})
    const year = auditSpot(days,run,q.from,q.end,q.cut)
    return [run.annual,run.dd,year.ret,year.dd]
  }
  const reference = q.precision.budgets.at(-1)
  const baseline = [reference.annual,reference.dd,reference.year,reference.yearDD]
  replay().forEach((n,i)=>near(n,baseline[i]))
  for (const [conditions,expected] of [
    [{news:false},[12.52,-5.30,4.58,-4.11]], [{gold:false},[2.65,-6.96,3.59,-1.95]],
    [{lag:1},[14.15,-5.30,7.61,-2.93]], [{lag:2},[13.43,-5.30,6.27,-3.44]]
  ]) assert.deepEqual(replay(conditions).map(n=>+n.toFixed(2)),expected)
})

test('消息必须次日生效，后续新闻不得影响此前评分，统计缺日则拒绝',()=>{
  const t = Date.UTC(2025,8,17)
  const before = eventDays(feed)
  assert.equal(before.get(t).bp,0)
  assert.equal(before.get(t+day).bp,-25)
  const changed = structuredClone(feed)
  Object.assign(changed.days.find(r=>r.t===t),{total:100,up:0,down:100})
  const after = eventDays(changed)
  assert.deepEqual(before.get(t),after.get(t))
  assert.ok(after.get(t+day).score<before.get(t+day).score)
  assert.deepEqual(before.get(t+4*day),after.get(t+4*day))
  changed.days.pop()
  assert.throws(()=>eventDays(changed),/新闻日统计/)
})

test('截断行情和新闻，只看 2025 仍能重现十条规则及其顺序',()=>{
  const rows = trainTurns(new Map([...days].filter(([t])=>t<q.cut)),{days:feed.days.filter(d=>d.t<q.cut)})
  const families = new Set()
  const first = rows.filter(({cfg})=>{
    if (families.has(cfg.family)) return false
    families.add(cfg.family)
    return true
  }).slice(0,10)
  assert.deepEqual(first.map(r=>r.cfg),q.frozen.map(i=>q.list[i].cfg))
  assert.equal(rows.length,1080)
  assert.equal(q.trials.length,rows.length)
  assert.equal(q.passed,q.trials.filter(r=>r.at(-1)).length)
  assert.equal(new Set(q.selected.map(i=>q.list[i].name)).size,10)
})

test('用原始 BTC 七日收益逐次对账，组合分年复利、年内贡献及无杠杆约束都成立',()=>{
  for (const row of q.list) {
    assert.equal(row.curve.length,q.btc.length)
    let n = 0, correct = 0
    for (const event of row.changes) {
      if (event.first || event.t+7*day>q.end) {
        assert.equal(event.move,undefined)
        continue
      }
      const move = 100*(days.get(event.t+6*day).BTC.c/days.get(event.t).BTC.o-1)
      near(move,event.move)
      n++
      if (event.active?move>0:move<0) correct++
    }
    assert.equal(row.n,n)
    near(100*correct/n,row.hit)
    near(100*row.wins/row.closed,row.win)
  }
  for (const m of [...Object.values(q.mixes).flat(),...q.precision.budgets]) {
    assert.ok(m.peakExposure<=100 && m.low<=m.yearDD && m.dd<=m.yearDD)
    near(m.ret,(100+m.prior)*(1+m.year/100)-100)
    near(m.curve.at(-1),m.ret)
    near(Object.values(m.pnl).reduce((a,b)=>a+b,0)/10000,m.ret-m.prior)
  }
  for (const key of ['selected','frozen']) {
    const vote = q.consensus[key]
    assert.equal(vote.count,q[key].filter(i=>q.list[i].current.active).length)
    near(vote.hit,100*(vote.strong.hit+vote.weak.hit)/vote.n)
  }
  assert.ok(q.precision.rule.win>=55 && q.precision.rule.hit>=55)
  assert.ok(report.gtc[0].funding<0 && report.gtc[1].shortPeak>100)
})

test('两份名单、每个信号和所有组合可展示，价差与防守盘隔离',()=>{
  for (const turnSet of ['selected','frozen']) {
    for (const [i,m] of q.mixes[turnSet].entries()) {
      const turnPick = String(i%10)
      const {html,chart} = spotView(report,{spotId:'turns',turnSet,turnPick,mixPick:String(i)})
      assert.doesNotMatch(html,/NaN|undefined|Infinity/)
      assert.equal(chart.lines[1].name,q.list[q[turnSet][turnPick]].name)
      assert.equal(chart.lines[0].values,m.curve)
      assert.equal(chart.end-(m.curve.length-1)*chart.interval,q.from)
      assert.equal((html.match(/data-turn-pick=/g)??[]).length,10)
    }
  }
  const {html} = spotView(report,{spotId:'pairs'})
  assert.match(html,/Gitcoin/)
  assert.match(html,/强平/)
  assert.doesNotMatch(html,/NaN|undefined|Infinity|日结持仓/)
})

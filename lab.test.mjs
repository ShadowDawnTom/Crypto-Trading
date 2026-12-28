import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compareSystems, finalists, runSystem } from './lab.mjs'
import { prepare } from './dual.mjs'
import { advance, valueBook } from './portfolio.mjs'
import { simulation } from './simulation.mjs'

const load = name => JSON.parse(readFileSync(new URL(name+'.json',import.meta.url),'utf8'))
const report = load('lab-report')
const bars = load('history')

test('复选与模拟盘采用相同成交信号。先跑半段再重启，净值和每币盈亏均与连续回放一致',()=>{
  // 选非调仓、无突破的起点，启动时没有盘中追单，之后才检验开盘成交与补算。
  const input = prepare(bars.slice(0,900))
  const start = advance(null,input.slice(0,151),finalists,input[150].t+1000,true)
  assert.equal(start.trades.length,0)
  const half = advance(start,input.slice(0,450),finalists,input[449].t+1000,true)
  const restored = advance(JSON.parse(JSON.stringify(half)),prepare(bars.slice(300,900)),finalists,input.at(-1).t+1000,true)
  const snapshot = valueBook(restored,input.at(-1),input.at(-1).t+14400000)
  const run = runSystem(input,'finalists')
  assert.ok(snapshot.count>0)
  assert.equal(snapshot.ret,run.mark)
  assert.deepEqual(snapshot.coins,run.coins)
  assert.ok(run.ret <= run.mark)
})

test('五段年度复算与已发布报告一致，币种净贡献能对账，独立年度不进入排名',()=>{
  const lab = compareSystems(bars,load('validation'),load('reserve'),load('hourly'),load('audit-year'))
  assert.deepEqual(lab,report)
  assert.ok(lab.audit.end<=lab.periods[0].start)
  for (const r of [...lab.list,...lab.groups]) {
    assert.equal(r.returns.length,5)
    assert.equal(r.positive,r.returns.filter(x=>x>0).length)
    assert.ok(Math.abs((1+r.annual/100)**5-r.returns.reduce((v,x)=>v*(1+x/100),1))<1e-10)
    assert.ok(r.exits>=r.wins)
  }
  for (const r of lab.reviews) {
    assert.ok(Math.abs(r.coins.reduce((sum,c)=>sum+c.pnl,0)-r.recent*10000)<0.0001)
    const {html} = simulation({report:{lab}},'lab',r.id)
    assert.ok(!/undefined|NaN/.test(html))
    assert.match(html,/币哥双均线/)
  }
  assert.equal(lab.yearDetail.find(r=>r.id==='multi').exits,32)
  assert.ok(!lab.list.some(r=>r.id==='multi'))
})

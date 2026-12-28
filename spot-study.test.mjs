import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runSpot,spotDays } from './spot-engine.mjs'
import { split,end,rankSpot,shortlist,spotStudy } from './spot-study.mjs'
import { systems } from './spot-rules.mjs'
import { spotView } from './spot-view.mjs'
import { simulation } from './simulation.mjs'

const load = async file=>JSON.parse(await readFile(new URL(file,import.meta.url),'utf8'))
const days = spotDays(await load('spot-binance.json'))
const gate = spotDays(await load('spot-gate.json'))
const study = spotStudy(days,gate)

test('每套策略编号唯一，物理删除复核期后初筛排序与分数不变',()=>{
  assert.ok(systems.length>=50)
  assert.equal(new Set(systems.map(r=>r.id)).size,systems.length)
  const frozen = shortlist(new Map([...days].filter(([t])=>t<split)))
  assert.deepEqual(study.list.map(r=>[r.id,r.score]),frozen.map(r=>[r.id,r.score]))
  assert.equal(frozen[0].id,study.first)
})

test('年化上限、回撤、成本和延迟测试分别有否决权',()=>{
  const pass = {annual:10,years:[2,5,6,-2],worst:-3,positive:80,orders:40,dd:-10}
  assert.ok(rankSpot(pass,5,5).passed)
  for (const change of [{annual:45},{dd:-12.1},{years:[3,-1,0,2]},{orders:2}]) {
    assert.equal(rankSpot({...pass,...change},5,5).passed,false)
  }
  assert.equal(rankSpot(pass,0,5).passed,false)
  assert.equal(rankSpot(pass,5,0).passed,false)
})

test('真实样本的分年复利、现金和币种对账，全部周期禁止借款',()=>{
  for (const r of study.list) {
    for (const run of [r.train,r.test,r.full]) {
      assert.ok(run.peakExposure<=100 && run.minCash>=0 && run.dd<=0 && run.lowDD<=run.dd)
      const product = run.years.reduce((factor,v)=>factor*(1+v/100),1)
      assert.ok(Math.abs(run.ret-(product-1)*100)<1e-6)
    }
    assert.ok(Math.abs(Object.values(r.pnl).reduce((a,b)=>a+b,0)-10000*r.test.ret)<1e-5)
    assert.equal(r.curve.length,r.benchmark.length)
  }
  const fixed = systems.find(r=>r.id==='tworise')
  const main = runSpot(days,fixed,split,end)
  const original = study.extra.variants.find(v=>v.short===30 && v.long===90)
  assert.equal(main.annual,original.annual)
})

test('全部方案可切换复核曲线，短样本与追加实验未进入初筛排名',()=>{
  const before = study.list.map(r=>r.id)
  for (const row of study.list) {
    for (const spotCurve of ['compare','peers']) {
      const state = {spotId:row.id,spotCurve,spotOrder:'risk',spotGroup:row.group}
      const rendered = simulation({},'spot',null,spotView(study,state))
      assert.ok(rendered.html.includes(row.name))
      assert.doesNotMatch(rendered.html,/NaN|undefined|Infinity/)
      assert.equal(rendered.chart.lines[0].name,row.name)
      assert.equal(rendered.chart.end-(rendered.chart.lines[0].values.length-1)*rendered.chart.interval,split)
    }
  }
  assert.deepEqual(study.list.map(r=>r.id),before)
  assert.equal(study.list.length,systems.length)
  assert.equal(study.stocks.length,5)
})

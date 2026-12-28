import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { universe } from './assets.mjs'
import { defensive,defenseStudy } from './spot-defense.mjs'
import { spotDays,day } from './spot-engine.mjs'
import { spotView } from './spot-view.mjs'

const read = async name=>JSON.parse(await readFile(new URL(name,import.meta.url),'utf8'))
const report = await read('spot-report.json')
const near = (a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≠ ${b}`)

test('单币先限额、总仓位再限额，月涨幅减半不向其他币重新分配',()=>{
  const x = Object.fromEntries([...universe,'PAXG'].map(s=>[s,{
    c:110,ma100:100,ma200:90,ret30:0.18,ret90:0.05,vol20:0.15,vol60:0.1
  }]))
  const signal = ()=>defensive().decide({x})
  assert.deepEqual(signal(),{BTC:0.075,ETH:0.075,SOL:0.075,BNB:0.075})
  x.BNB.ret30 = 0.075
  near(signal().BNB,0.0375)
  near(signal().ETH,0.075)
  x.BTC.c = 100
  near(signal().PAXG,0.20)
  x.BTC.ret90 = 0
  x.PAXG.vol60 = 0.4
  near(signal().PAXG,0.10)
  assert.deepEqual(Object.keys(signal()),['PAXG'])
  x.PAXG.ret30 = -0.01
  assert.deepEqual(signal(),{})
  x.BTC.ma200 = null
  assert.throws(signal,/预热/)
})

test('真实样本复算与页面报告一致，逐币贡献、回撤和日线时间轴可复核',async()=>{
  const days = spotDays(await read('spot-binance.json'))
  const study = defenseStudy(days,spotDays(await read('spot-gate.json')))
  const rounded = JSON.parse(JSON.stringify(study,(_,v)=>typeof v==='number'?+v.toFixed(6):v))
  assert.deepEqual(rounded,report.defense)
  for (const [t,x] of days) {
    if (t<report.start-day) continue
    const w = defensive().decide({x})
    const weights = universe.map(s=>w[s]??0)
    assert.ok(weights.every(v=>v>=0 && v<=0.08))
    assert.ok(weights.reduce((a,b)=>a+b,0)<=0.30000001 && (w.PAXG??0)<=0.20)
  }
  for (const r of [study.main,study.previous]) {
    const y = r.year
    near(y.ret,r.calendar.at(-1))
    near(y.net-y.initial,Object.values(y.pnl).reduce((a,b)=>a+b,0))
    near(y.dd,Math.min(...y.drawdown))
    assert.ok(y.peakAt>=study.cut && y.troughAt>=y.peakAt && y.troughAt<=report.end)
    assert.ok(r.full.minCash>=0 && r.full.peakExposure<=100)
  }
  near(study.previous.annual,report.extra.full.annual)
  near(study.previous.year.loss.BNB,-100400.280139)
  near(study.main.annual,14.983092)
  near(study.main.yearDD,-2.127589)
  assert.equal(study.main.year.flatDays,213)
  assert.equal(Math.round(study.main.year.exposure*100),660)
  assert.equal(study.variants.length,27)
  const fixed = study.variants.find(x=>x.risk===0.22 && x.ramp===0.15 && x.gold===0.2)
  near(study.main.annual,fixed.annual)
  assert.ok(study.checks.some(r=>r.ret<0))
})

test('防守页能切换年内与六年曲线，等待起算时独立显示现金和零笔成交',()=>{
  for (const spotRisk of ['drawdown','year','full']) {
    const {html,chart} = spotView(report,{spotRisk})
    assert.doesNotMatch(html,/NaN|undefined|Infinity/)
    assert.equal(chart.lines.length,2)
    for (const line of chart.lines) {
      assert.equal(chart.end-(line.values.length-1)*day,spotRisk==='full'?report.start:report.defense.cut)
    }
  }
  const state = {spotId:'watch'}
  const w = {capital:1e6,cash:1e6,net:1e6,orders:0,fills:[],ret:0,dd:0,ytd:0,
    start:report.end+day,end:report.end,weights:{},target:{}}
  assert.match(spotView(report,state).html,/暂未取得/)
  const {html,chart} = spotView(report,state,w)
  assert.equal(chart,null)
  assert.match(html,/等待起算/)
  assert.match(html,/尚无模拟成交/)
  assert.doesNotMatch(html,/14\.98|NaN|undefined|Infinity/)
  assert.match(spotView(report,state,{...w,paused:true}).html,/同步暂停/)
  assert.match(spotView(report,{spotId:report.first}).html,/策略对照/)
})

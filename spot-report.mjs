import { readFile, writeFile, rename } from 'node:fs/promises'
import { spotDays } from './spot-engine.mjs'
import { spotStudy } from './spot-study.mjs'
import { defenseStudy } from './spot-defense.mjs'
import { turnStudy } from './spot-turns.mjs'
import { pairStudy } from './spot-pairs.mjs'
import { gtcStudy } from './spot-gtc.mjs'

const path = file => new URL(file,import.meta.url)
const load = async file=>JSON.parse(await readFile(path(file),'utf8'))
const data = spotDays(await load('spot-binance.json'))
const gate = spotDays(await load('spot-gate.json'))
const report = spotStudy(data,gate)
// 额外研究单列，旧排名仍只读取原来的训练期。
report.defense = defenseStudy(data,gate)
report.turns = turnStudy(data,await load('spot-headlines.json'))
report.pairs = pairStudy(data,gate)
const contract = await load('spot-gtc.json')
report.gtc = [0.05,0.25].map(leg=>gtcStudy(gate,contract,leg))
// 页面可按需读取精简报告。原始行情、运行中账户以及没有验证通过的中间文件都不公开。
const json = JSON.stringify(report,(_,v)=>{
  if (typeof v!=='number') return v
  if (!Number.isFinite(v)) throw Error('回测数据非有限值')
  return +v.toFixed(6)
})+'\n'
await writeFile(path('spot-next.json'),json,{encoding:'utf8'})
const checked = await load('spot-next.json')
if (JSON.stringify(checked)+'\n'!==json || new Set(checked.list.map(r=>r.id)).size!==checked.list.length) throw Error('现货报告复读失败')
await rename(path('spot-next.json'),path('spot-report.json'))
console.log('现货方案',checked.list.length,'初筛',checked.list.filter(r=>r.passed).length,'通过复核',checked.list.filter(r=>r.checked).length)
console.table(checked.list.slice(0,10).map(({id,train,test,full,checked})=>({
  id,train:train.annual,test:test.annual,dd:test.dd,annual:full.annual,fullDD:full.dd,checked
})))

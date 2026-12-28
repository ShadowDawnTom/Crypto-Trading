import { readFile, writeFile, rename } from 'node:fs/promises'
import { compareSystems } from './lab.mjs'

// 历史研究与每分钟行情刷新分离。修改样本或策略后运行 node lab-report.mjs 更新整份结果。
const path = file => new URL(file,import.meta.url)
const load = async file => JSON.parse(await readFile(path(file),'utf8'))
const samples = await Promise.all(['history','validation','reserve','hourly','audit-year'].map(name=>load(name+'.json')))
const report = compareSystems(...samples)
const json = JSON.stringify(report)+'\n'
await writeFile(path('lab-next.json'),json,{encoding:'utf8'})
if (JSON.stringify(await load('lab-next.json'))+'\n' !== json) throw Error('研究报告写入结果不一致')
await rename(path('lab-next.json'),path('lab-report.json'))
console.log('年度评测完成',report.list.length,'套 4H 策略，另含 1H 复核。')

import { inflateRawSync, crc32 } from 'node:zlib'
import { readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { hour, universe } from './assets.mjs'

// 固定月档方便复核。前七个月只用来预热，资金费从最早允许交易的日期开始取。
const start = Date.UTC(2020,10,1)
const fundingStart = Date.UTC(2021,5,1)
const end = Date.UTC(2026,11,1)
const step = 4*hour
const path = file => new URL(file,import.meta.url)
const source = 'https://data.binance.vision/data/futures/um/monthly/'

/** 只解析币安单个 CSV 的月档，不落盘解压。核对大小和校验码后再按 UTF-8 读取。 */
function rows(zip) {
  if (zip.readUInt32LE() !== 0x04034b50 || zip.readUInt16LE(8) !== 8) throw Error('月档格式不符')
  const offset = 30 + zip.readUInt16LE(26) + zip.readUInt16LE(28)
  const bytes = inflateRawSync(zip.subarray(offset,offset+zip.readUInt32LE(18)),{maxOutputLength:1000000})
  if (crc32(bytes) !== zip.readUInt32LE(14) || bytes.length !== zip.readUInt32LE(22)) throw Error('月档校验失败')
  const lines = new TextDecoder('utf-8',{fatal:true}).decode(bytes).trim().split(/\r?\n/)
  if (/^(open_time|calc_time),/.test(lines[0])) lines.shift()
  return lines.map(line=>line.split(',').map(v=>v.trim() ? Number(v) : NaN))
}

/** 取单个合约的整月数据，短暂断线限次重试。缺文件不能用其他交易所拼凑。 */
async function fetchArchive(file,base=source) {
  for (let i=0;i<4;i++) {
    try {
      const res = await fetch(base+file+'.zip',{signal:AbortSignal.timeout(20000)})
      if (!res.ok) throw Error('HTTP '+res.status)
      return rows(Buffer.from(await res.arrayBuffer()))
    } catch (e) {
      if (i === 3) throw Error(file+' '+e.message)
      await wait(800*(i+1))
    }
  }
}

// 若下载完整但校验未通过，可在排查后只重跑校验，避免重复请求相同的月档。
const resume = process.argv.includes('--verify')
const series = resume ? JSON.parse(await readFile(path('swing-verify.json'),'utf8'))
  : Object.fromEntries(universe.map(s=>[s,{bars:[],fees:[]}]))
const jobs = []
for (let month=start;month<end;) {
  const date = new Date(month)
  const label = date.toISOString().slice(0,7)
  for (const s of universe) {
    const pair = s+'USDT'
    jobs.push({s,key:'bars',file:`klines/${pair}/4h/${pair}-4h-${label}`})
    if (month>=fundingStart) jobs.push({s,key:'fees',file:`fundingRate/${pair}/${pair}-fundingRate-${label}`})
  }
  month = date.setUTCMonth(date.getUTCMonth()+1)
}

// 限制同时请求数。各月返回先后不同，合并后一律按时间重排。
let count = 0
await Promise.all(Array.from({length:5},async()=>{
  while (!resume && jobs.length) {
    const {s,key,file} = jobs.shift()
    const data = await fetchArchive(file)
    series[s][key].push(...data.map(row=>row.slice(0,key==='bars'?5:3)))
    if (++count%80===0) console.log('已核对月档',count)
    await wait(120)
  }
}))
if (!resume) await writeFile(path('swing-verify.json'),JSON.stringify(series)+'\n',{encoding:'utf8'})
for (const [s,{bars,fees}] of Object.entries(series)) {
  // SOL 月档缺了五天，按缺失日期从同一合约的日档补回，仍须通过完整时间轴校验。
  if (bars.length<(end-start)/step) {
    const known = new Set(bars.map(row=>row[0]))
    const dates = new Set()
    for (let t=start;t<end;t+=step) if (!known.has(t)) dates.add(new Date(t).toISOString().slice(0,10))
    if (dates.size>10) throw Error(s+' 月档缺失过多')
    for (const date of dates) {
      const rows = await fetchArchive(`klines/${s}USDT/4h/${s}USDT-4h-${date}`,source.replace('monthly','daily'))
      bars.push(...rows.filter(([t])=>!known.has(t)).map(row=>row.slice(0,5)))
    }
  }
  bars.sort((a,b)=>a[0]-b[0])
  fees.sort((a,b)=>a[0]-b[0])
  if (bars.length!==(end-start)/step) throw Error(s+' K 线总数不符 '+bars.length)
  for (const [i,[t,o,h,l,c]] of bars.entries()) {
    if (t!==start+i*step || ![o,h,l,c].every(v=>Number.isFinite(v)&&v>0) ||
        l>Math.min(o,c) || h<Math.max(o,c)) throw Error(s+' K 线异常 '+t)
  }
  // 结算戳常比整点晚几毫秒。不能把一次结算移到下一根 K 线，也不能悄悄漏掉资金费。
  let prev = fundingStart-8*hour
  for (const row of fees) {
    const [raw,interval,rate] = row
    const t = Math.round(raw/hour)*hour
    // SOL 在 2022-11-10 04:00 UTC 才从四小时切换为两小时，上一笔是 00:00。
    const elapsed = s==='SOL' && t===Date.UTC(2022,10,10,4) ? 4 : interval
    if (Math.abs(raw-t)>60000 || t%(2*hour) || ![2,4,8].includes(interval) || t-prev!==elapsed*hour ||
        !Number.isFinite(rate) || Math.abs(rate)>0.1) throw Error(s+' 资金费异常 '+row+' 上笔 '+prev)
    row[0] = prev = t
  }
  if (prev!==end-8*hour) throw Error(s+' 资金费尾段不完整')
  console.log(s,bars.length,fees.length)
}
const json = JSON.stringify({source,start,fundingStart,end,series})+'\n'
await writeFile(path('swing-history-next.json'),json,{encoding:'utf8'})
const saved = JSON.parse(await readFile(path('swing-history-next.json'),'utf8'))
if (JSON.stringify(saved)+'\n' !== json) throw Error('历史行情复读失败')
await rename(path('swing-history-next.json'),path('swing-history.json'))
await unlink(path('swing-verify.json'))
console.log('已核对全部合约行情与资金费')

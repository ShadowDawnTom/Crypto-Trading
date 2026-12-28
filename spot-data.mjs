import { readFile, writeFile, rename } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { hour } from './assets.mjs'

// 主样本和跨所复核使用独立现货报价。股票代币只有短历史，绝不拿原股或合约补齐。
const coins = ['BTC','ETH','BNB','SOL','XRP','LINK','ADA','LTC','DOGE','BCH','TRX','XLM','PAXG']
const end = Date.UTC(2026,11,26)
const day = 24*hour
const gate = process.argv.includes('--gate')
const venue = gate ? 'gate' : 'binance'
const start = gate ? Date.UTC(2024,0,1) : Date.UTC(2020,2,1)
const symbols = gate ? [...coins,'MSTRX','NVDAX'] : coins
const file = name=>new URL('spot-'+venue+name+'.json',import.meta.url)
const series = Object.fromEntries(symbols.map(s=>[s,[]]))

/** 只请求已结束的区间，交易所返回的量统一取 USDT 成交额。限流时等待重试，禁止静默补值。 */
async function download(s,a,b) {
  const url = gate
    ? `https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${s}_USDT&interval=1d&from=${a/1000}&to=${b/1000-1}`
    : `https://data-api.binance.vision/api/v3/klines?symbol=${s}USDT&interval=4h&startTime=${a}&endTime=${b-1}&limit=1000`
  for (let i=0;i<4;i++) {
    try {
      const res = await fetch(url,{signal:AbortSignal.timeout(16000)})
      if (!res.ok) throw Error('HTTP '+res.status)
      const data = await res.json()
      return data.map(r=>{
        if (gate && String(r.at(-1))!=='true') throw Error('日线未收盘')
        const row = gate ? [r[0]*1000,r[5],r[3],r[4],r[2],r[1]] : [r[0],r[1],r[2],r[3],r[4],r[7]]
        if (row[0]<a || row[0]>=b) throw Error('时间越界')
        return row.map(Number)
      })
    } catch (error) {
      if (i===3) throw Error(s+' '+new Date(a).toISOString()+' '+(error.cause?.code||error.message))
      await wait((i+1)*1400)
    }
  }
}

if (end>Date.now()) throw Error('样本包含尚未收盘的行情')
const jobs = []
for (const s of symbols) {
  const span = (gate ? 880 : 165)*day
  const since = ['MSTRX','NVDAX'].includes(s) ? Date.UTC(2025,6,1) : start
  for (let a=since;a<end;a+=span) jobs.push([s,a,Math.min(end,a+span)])
}
const errors = []
// 限制并发，待所有分页成功再合并写入，避免部分行情覆盖旧样本。
await Promise.all(Array.from({length:4},async()=>{
  while (jobs.length) {
    const job = jobs.shift()
    try { series[job[0]].push(...await download(...job)) }
    catch (error) { errors.push(error.message) }
    await wait(210)
  }
}))
if (errors.length) throw Error(errors.join(' · '))
for (const [s,rows] of Object.entries(series)) {
  rows.sort((a,b)=>a[0]-b[0])
  const span = gate ? day : 4*hour
  let gaps = 0
  for (const [i,[t,o,h,l,c,v]] of rows.entries()) {
    if (t%span || (i && t<=rows[i-1][0]) || ![o,h,l,c].every(x=>Number.isFinite(x)&&x>0) ||
        l>Math.min(o,c) || h<Math.max(o,c) || !(v>=0 && Number.isFinite(v))) throw Error(s+' K 线异常 '+t)
    if (i && t!==rows[i-1][0]+span) gaps++
  }
  if (rows.at(-1)?.[0]!==end-span) throw Error(s+' 缺少尾部行情')
  console.log(s,rows.length,new Date(rows[0][0]).toISOString(),gaps,'处间隔异常，零成交',rows.filter(r=>!r[5]).length)
}
const text = JSON.stringify({venue,start,end,series})+'\n'
await writeFile(file('-next'),text,{encoding:'utf8'})
if (JSON.stringify(JSON.parse(await readFile(file('-next'),'utf8')))+'\n'!==text) throw Error('行情复读失败')
await rename(file('-next'),file(''))

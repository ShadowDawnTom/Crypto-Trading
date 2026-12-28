import { readFile,writeFile,rename,unlink } from 'node:fs/promises'
import { createHash,randomUUID } from 'node:crypto'
import { day,spotDays } from './spot-engine.mjs'
import { startTrio,liveScore,traded,updateTrio,trioView } from './spot-trio.mjs'
import { getLiveEvents } from './live-events.mjs'

const root = new URL('./',import.meta.url)
const midnight = now=>Math.floor(now/day)*day
const endpoint = 'https://data-api.binance.vision/api/v3/'
const tick = day/6
const load = async name=>JSON.parse(await readFile(new URL(name,root),'utf8'))

/** 只允许公开行情。报价与本机时钟偏离过大时停更，不能拿旧报价重新成交。 */
async function get(url,fetcher) {
  const res = await fetcher(endpoint+url,{signal:AbortSignal.timeout(12000),redirect:'error'})
  if (!res.ok) throw Error('币安现货 HTTP '+res.status)
  return res.json()
}

export async function pricesNow(fetcher=fetch) {
  const symbols = traded.map(s=>s+'USDT')
  const quotes = await get('ticker/24hr?type=MINI&symbols='+encodeURIComponent(JSON.stringify(symbols)),fetcher)
  const at = Date.now(), prices = {}
  for (const s of traded) {
    const row = quotes.find(r=>r.symbol===s+'USDT')
    if (!(+row?.lastPrice>0 && Number.isFinite(+row.lastPrice) && Math.abs(at-row.closeTime)<300000)) {
      throw Error(s+' 报价过期或缺失')
    }
    prices[s] = +row.lastPrice
  }
  return {at,prices}
}

/** 只在新 UTC 日发生时抓取完整 4H 线。用原来的预热段保持 ADX 和 OBV 的计算起点。 */
export async function lastDay(raw,t,fetcher=fetch) {
  if (t<raw.end || t%day || t>Date.now()) throw Error('日线边界异常')
  const start = raw.end
  const jobs = Object.entries(raw.series)
  const series = {}
  await Promise.all(Array.from({length:3},async()=>{
    while (jobs.length) {
      const [s,seed] = jobs.shift()
      const all = seed.slice()
      for (let a=start;a<t;a+=165*day) {
        const b = Math.min(a+165*day,t)
        const page = await get(`klines?symbol=${s}USDT&interval=4h&startTime=${a}&endTime=${b-1}&limit=1000`,fetcher)
        if (!Array.isArray(page) || page.length!==(b-a)/tick) throw Error(s+' 日线不完整')
        for (const [i,row] of page.entries()) {
          if (row[0]!==a+i*tick || row[6]!==row[0]+tick-1) throw Error(s+' 行情时间异常')
          all.push([row[0],+row[1],+row[2],+row[3],+row[4],+row[7]])
        }
      }
      series[s] = all
    }
  }))
  return spotDays({venue:'binance',series,end:t}).get(t-day)
}

// 账本只在整份复读及资金对账都通过后替换，不能用新建的空账户覆盖坏文件。
function encode(data) {
  const body = JSON.stringify(data,(_,v)=>{
    if (typeof v==='number' && !Number.isFinite(v)) throw Error('模拟记录有异常数值')
    return v
  })
  return JSON.stringify({digest:createHash('sha256').update(body,'utf8').digest('hex'),data})+'\n'
}

export async function readTrio(file) {
  let text
  try { text = await readFile(file,'utf8') }
  catch (error) {
    if (error.code==='ENOENT') return null
    throw error
  }
  const {data} = JSON.parse(text)
  if (encode(data)!==text || data.version!==1 || data.accounts.length!==3 || data.capital!==1e6 ||
      !Number.isFinite(data.net) || traded.some(s=>!Number.isFinite(data.prices[s]) || data.prices[s]<=0) ||
      !(data.at>=data.started && data.at<=Date.now()+30000 && data.decided<=midnight(data.at))) {
    throw Error('三策略账本校验失败')
  }
  let net = 0
  for (const a of data.accounts) {
    const sum = a.cash+Object.entries(a.pos).reduce((v,[s,p])=>v+p.qty*data.prices[s],0)
    if (!Number.isFinite(a.cash) || !Number.isFinite(a.net) ||
        Object.entries(a.pos).some(([s,p])=>!traded.includes(s) || !Number.isFinite(p.qty) || p.qty<=0) ||
        !(a.cash>=0 && a.net>0 && Math.abs(a.net-sum)<1e-5)) throw Error('子账户对账失败')
    net += a.net
  }
  if (Math.abs(data.net-net)>1e-5) throw Error('三策略权益对账失败')
  return data
}

/** 提交前检查前一个版本，重启或意外双开时不接受过期写入。 */
export async function saveTrio(file,book,previous) {
  const temp = new URL(file.href+'.'+randomUUID()+'.tmp')
  const text = encode(book)
  try {
    await writeFile(temp,text,{encoding:'utf8',flag:'wx'})
    if (encode(await readTrio(temp))!==text) throw Error('三策略账本落盘不完整')
    const disk = await readTrio(file)
    if ((disk?encode(disk):null)!==(previous?encode(previous):null)) throw Error('三策略账本已被其他进程修改')
    await rename(temp,file)
  } finally {
    try { await unlink(temp) } catch (error) { if (error.code!=='ENOENT') throw error }
  }
}

/**
 * 服务单实例串行调用。实际成交只用拿到的当前报价，不把服务关闭期间的收益倒填进来。
 * 日内消息滚动刷新供观察，已经执行的日信号保持不变。
 */
export function trioTracker(fetcher=fetch,file=new URL('spot-trio.json',root)) {
  let book,events
  let status = {paused:true,message:'正在同步三策略模拟盘'}
  const current = ()=>status
  async function update() {
    try {
      book ??= await readTrio(file)
      const now = Date.now(), t = midnight(now)
      const need = !book || book.decided<t
      const refresh = !events?.ok || now-events.at>=600000 || midnight(events.at)!==t
      const fresh = refresh ? getLiveEvents(now,fetcher) : Promise.resolve(events)
      let base = book, x, news
      if (need) {
        const raw = await load('spot-binance.json')
        if (!book) {
          const q = (await load('spot-report.json')).turns
          const initial = startTrio(q,raw,await load('spot-headlines.json'),now)
          base = initial.book
          if (t===raw.end) { x = initial.x; news = {...initial.news,at:t} }
        }
        x ??= await lastDay(raw,t,fetcher)
      }
      events = await fresh
      // 优先采用收盘前二十分钟内的已保存快照。长时间休眠后只取截至昨日可见的记录。
      if (need && !news) {
        if (book?.next?.day===t && t-book.next.at<=1200000) news = book.next
        else if (events.ok && (!events.fed || events.fed.at<=t)) news = liveScore(events,t)
      }
      const quote = await pricesNow(fetcher)
      if (midnight(quote.at)!==t) throw Error('跨日等待重新同步')
      const next = updateTrio(base,{...quote,x,news})
      if (events.ok) next.next = {...liveScore(events,t+day),day:t+day}
      next.newsOK = events.ok
      await saveTrio(file,next,book)
      book = next
      status = {...trioView(book),preview:book.next,newsOK:events.ok,paused:false,
        message:book.decided<t?'等待完整消息，今日暂不换仓':events.ok?'':'新闻更新失败，保留上次有效快照'}
    } catch (error) {
      console.warn('三策略模拟暂停',error.message)
      status = {...(book?trioView(book):{}),paused:true,message:'本轮更新失败，保留上次记录并自动重试'}
    }
    return status
  }
  return {current,update}
}

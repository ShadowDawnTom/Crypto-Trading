import { createServer } from 'node:http'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { history, market } from './quotes.mjs'
import { hour, universe } from './assets.mjs'
import { advance, study, valueBook, validateBook, contrast } from './portfolio.mjs'
import { basket, research } from './selection.mjs'
import { finalists } from './lab.mjs'
import { prepare } from './dual.mjs'
import { collectNews,prioritize } from './news.mjs'
import { trioTracker } from './trio-runner.mjs'
import { calendar } from './calendar.mjs'
import { cryptoCalendar } from './crypto-calendar.mjs'
import { loadWatch,advanceWatch,watchSummary } from './spot-watch.mjs'

const local = name => fileURLToPath(new URL(name, import.meta.url))
const load = async name => JSON.parse(await readFile(local(name), 'utf8'))
let news = { updated:0, sources:[], items:[] }
try {
  const cache = await load('news-cache.json')
  if (Array.isArray(cache.items) && Array.isArray(cache.sources)) news = cache
} catch (error) {
  // 新闻缓存是可再生数据，缓存损坏也不允许中断模拟账本。
  if (error.code !== 'ENOENT') console.warn('新闻缓存不可用', error.message)
}

/** 服务端独立调度，打开多个标签不会重复请求上游。落盘失败时仍能使用内存中的数据。 */
async function syncNews() {
  try {
    news = await collectNews(news)
    const encoded = JSON.stringify(news) + '\n'
    await writeFile(local('news-next.json'), encoded, {encoding:'utf8'})
    if (await readFile(local('news-next.json'), 'utf8') !== encoded) throw Error('新闻缓存不完整')
    await rename(local('news-next.json'), local('news-cache.json'))
  } catch (error) {
    console.warn('新闻同步失败', error.message)
  } finally {
    setTimeout(syncNews, 180000)
  }
}
const original = await load('history.json')
const early = await load('validation.json')
const report = study(original)
const selected = report.rows.slice(0, 3).map(r => r.id)
report.comparison = [contrast(original, selected), contrast(original.slice(-1230), selected), contrast(early, selected)]
const four = hour * 4
const port = Number(process.env.PORT || 5178)
let quotes = await load('snapshot.json')
let book
let shadow
let trial
let trialBlocked = false
let trialPaused = true
let forward
let forwardBlocked = false
let forwardPaused = true
let offline = true
let paused = true
let running
let checked = 0

try {
  book = await load('paper.json')
  validateBook(book, selected)
  if (book.accounts.some(a => a.guard)) throw Error('原账户不能混入保护版')
} catch (error) {
  // 仅在首次没有文件时初始化，损坏的账本绝不能被空账户覆盖。
  if (error.code !== 'ENOENT') throw error
}

try {
  shadow = await load('shadow.json')
  validateBook(shadow, selected)
  if (!book || shadow.start !== book.start || !shadow.accounts.every(a => a.guard)) throw Error('对照账户不匹配')
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}

try {
  trial = await load('trial.json')
  validateBook(trial, basket)
  if (!trial.accounts.every(a => a.guard === true)) throw Error('新组合必须启用保护')
} catch (error) {
  // 实验账本异常时单独停用，既不能覆盖原文件，也不应阻止旧账户更新。
  if (error.code !== 'ENOENT') {
    trialBlocked = true
    console.warn('新组合账本需复核', error.message)
  }
}

// 报告与运行中的策略必须一一对应。文件缺失或损坏时保留旧账户，不能回填历史盈利。
try {
  const lab = await load('lab-report.json')
  if (lab.finalists.join() !== finalists.join()) throw Error('评测名单不符')
  report.lab = lab
  try {
    forward = await load('forward.json')
    validateBook(forward,finalists)
    if (!forward.accounts.every(a=>a.guard === true)) throw Error('复选组合保护缺失')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
} catch (error) {
  forwardBlocked = true
  console.warn('复选组合需复核',error.message)
}

// 各账本独立落盘，若中途退出，下次只补尚未写入的那本。
async function persist(next, name) {
  validateBook(next, name === 'forward' ? finalists : name === 'trial' ? basket : selected)
  const data = JSON.stringify(next) + '\n'
  const temp = local(name + '.next.json')
  await writeFile(temp, data, { encoding: 'utf8' })
  if (await readFile(temp, 'utf8') !== data) throw Error('账本写入不完整')
  await rename(temp, local(name + '.json'))
  return next
}

/** 首次对照只复制一次原持仓，不重新下单。两本账使用同一组已收盘信号和开盘报价。 */
async function settle() {
  const now = Date.now()
  const current = Math.floor(now / four) * four
  const first = book ? Math.min(book.last, shadow?.last ?? book.last) + four : current
  let bars
  if (first <= current) {
    if (current - first > 365 * 24 * hour) throw Error('账本时段异常，需复核')
    bars = await history(first - 150 * four, current + four, true)
    const at = Date.now()
    if (!book || book.last < current) book = await persist(advance(book, bars, selected, at), 'paper')
    if (shadow && shadow.last < current) shadow = await persist(advance(shadow, bars, selected, at), 'shadow')
  }
  if (book.last !== current || (shadow && shadow.last !== current)) throw Error('账本时段异常，需复核')
  if (!shadow) {
    const copy = structuredClone(book)
    copy.fork = Date.now()
    for (const a of copy.accounts) a.guard = true
    shadow = await persist(copy, 'shadow')
  }
  return bars
}

/** 新组合从启动时现金开始。原盘补算的历史只能预热，不能给新账户倒填历史利润。 */
async function settleTrial(bars) {
  if (trialBlocked) return
  const current = book.last
  if (trial?.last !== current) {
    const first = trial ? trial.last + four : current
    if (first > current || current - first > 365 * 24 * hour) throw Error('新组合时段需复核')
    const start = first - 121 * four
    const input = bars && bars[0].t <= start ? bars.slice((start - bars[0].t) / four)
      : await history(start,current + four,true)
    trial = await persist(advance(trial,input,basket,Date.now(),true),'trial')
  }
  trialPaused = false
}

/** 复选盘使用独立账本。六线信号从 150 根已收盘数据计算，当前未收盘行情只用作成交报价。 */
async function settleForward(bars) {
  if (forwardBlocked) return
  const current = book.last
  if (forward?.last !== current) {
    const first = forward ? forward.last + four : current
    if (first > current || current - first > 365 * 24 * hour) throw Error('复选盘时段需复核')
    const start = first - 150 * four
    const rows = bars && bars[0].t <= start ? bars.slice((start-bars[0].t)/four)
      : await history(start,current+four,true)
    const input = prepare(rows.slice(0,-1))
    input.push(rows.at(-1))
    forward = await persist(advance(forward,input,finalists,Date.now(),true),'forward')
  }
  forwardPaused = false
}

/** 本地服务独立于浏览器运行。共享进行中的刷新，避免多开页面重复请求和重复记账。 */
function update() {
  if (running) return running
  if (Date.now() - checked < 15000) return
  checked = Date.now()
  running = (async () => {
    try {
      quotes = await market(quotes)
      offline = false
    } catch (error) {
      offline = true
      console.warn('使用上次行情', error.message)
    }
    try {
      // 未拿到四币同步的新报价时不推进账本。恢复时重放中断期间的每个开盘。
      if (offline || universe.some(s => !quotes.markets[s])) throw Error('缺少模拟盘行情')
      const bars = await settle()
      paused = false
      try {
        await settleTrial(bars)
      } catch (error) {
        trialPaused = true
        console.warn('暂停新组合',error.message)
      }
      try {
        await settleForward(bars)
      } catch (error) {
        forwardPaused = true
        console.warn('暂停复选盘',error.message)
      }
    } catch (error) {
      paused = true
      console.warn('暂停模拟', error.message)
    }
  })().finally(() => { running = null })
  return running
}

let watchBook, spotWatch = {paused:true}

/** 日更的防守盘与四小时模拟账户分开。只在新的一天补行情，出错保留前次结算。 */
async function syncSpotWatch() {
  try {
    watchBook ??= await loadWatch()
    watchBook = await advanceWatch(watchBook)
    spotWatch = {...watchSummary(watchBook),paused:false}
  } catch (error) {
    spotWatch = {...(watchBook ? watchSummary(watchBook) : {}),paused:true}
    console.warn('暂停防守模拟盘',error.message)
  } finally {
    // 上一次请求和落盘都结束后再定时，避免重入。
    setTimeout(syncSpotWatch,600000)
  }
}

// 独立轮询和记账，浏览器刷新不能触发换仓，也不会与前一轮写入重叠。
const trio = trioTracker()
async function syncTrio() {
  await trio.update()
  setTimeout(syncTrio,60000)
}

function payload() {
  const available = book && universe.every(s => quotes.markets[s]) && quotes.at >= book.last
  const prices = available && Object.fromEntries(universe.map(s => [s, [0, 0, 0, quotes.markets[s].q.last]]))
  return JSON.stringify({
    ...quotes, offline, paused, report, spotWatch, trio:trio.current(),
    forwardPaused: paused || forwardPaused,
    forward: available && !forwardBlocked && forward?.last === book.last ? valueBook(forward,prices,quotes.at) : null,
    trialPaused: paused || trialPaused,
    trial: available && !trialBlocked && trial?.last === book.last ? valueBook(trial, prices, quotes.at) : null,
    shadow: available && shadow?.last === book.last ? {
      ...valueBook(shadow, prices, quotes.at), afterFork: shadow.trades.filter(t => t.t >= shadow.fork).length
    } : null,
    paper: available ? valueBook(book, prices, quotes.at) : null
  })
}

// 只允许页面、公开行情和模拟摘要。请求参数不能指定文件、上游地址或交易动作。
const files = new Set(['index.html', 'styles.css', 'app.mjs', 'assets.mjs', 'charts.mjs',
  'swing-view.mjs', 'swing-report.json',
  'spot-view.mjs', 'spot-report.json',
  'indicators.mjs', 'coins.mjs', 'ui.mjs', 'simulation.mjs', 'scanner.mjs', 'technical.mjs', 'bulletin.mjs', 'STRATEGIES.md'])
const server = createServer(async (req, res) => {
  try {
    const path = req.url.split('?')[0]
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
    if (req.method !== 'GET') return res.writeHead(405).end()
    if (path === '/api/news') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      return res.end(JSON.stringify({ ...news, items:prioritize(news.items), events: [...calendar, ...cryptoCalendar] }), 'utf8')
    }
    if (path === '/api/status' || path === '/api/refresh') {
      if (path === '/api/refresh') await update()
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      return res.end(payload(), 'utf8')
    }
    const name = path === '/' ? 'index.html' : path.slice(1)
    if (!files.has(name)) return res.writeHead(404).end()
    const mime = { html: 'text/html', css: 'text/css', mjs: 'text/javascript', md: 'text/plain', json: 'application/json' }
    const source = await readFile(local(name), 'utf8')
    res.writeHead(200, { 'Content-Type': mime[name.split('.').at(-1)] + '; charset=utf-8' })
    res.end(source, 'utf8')
  } catch (error) {
    console.error('请求处理失败', error.message)
    res.writeHead(500).end()
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log('CoinPulse  http://127.0.0.1:' + port)
  // 先监听端口再计算较慢的历史回测，启动器不会因回测时间较长而重复开服务。
  load('reserve.json').then(reserve => {
    report.research = research(original,early,reserve)
  }).catch(error => {
    report.research = null
    console.warn('收益研究不可用', error.message)
  }).finally(() => {
    // 首次回测会同步占用主线程，等它结束再开始计算上游请求的超时。
    syncTrio()
    syncNews()
  })
  update()
  setInterval(update, 60000)
  syncSpotWatch()
})

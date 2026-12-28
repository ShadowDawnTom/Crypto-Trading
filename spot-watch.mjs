import { readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { universe } from './assets.mjs'
import { day, runSpot, spotDays } from './spot-engine.mjs'
import { defensive } from './spot-defense.mjs'

const symbols = [...universe, 'PAXG']
const capital = 1_000_000
const tick = day / 6
const midnight = now => Math.floor(now / day) * day

// 保存冻结的策略版本和原始四小时线。成交与净值始终从同一份行情重放，重启不重复入账。
function encode(data) {
  const digest = createHash('sha256').update(JSON.stringify(data), 'utf8').digest('hex')
  return JSON.stringify({ digest, data }) + '\n'
}

async function read(file) {
  try { return await readFile(file, 'utf8') }
  catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

/** 新快照完整复读后再替换。若磁盘账本在运行中被改动或损坏，保留原文件供复核。 */
async function save(file, data, previous) {
  const text = encode(data)
  const tmp = new URL(file.href + '.' + randomUUID() + '.tmp')
  try {
    await writeFile(tmp, text, { encoding: 'utf8', flag: 'wx' })
    if (await read(tmp) !== text) throw Error('现货观察账本复读失败')
    if (await read(file) !== previous) throw Error('现货观察账本已变化，请重新加载')
    await rename(tmp, file)
  } finally {
    try { await unlink(tmp) } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}

/** 按完整日复放模拟。预热期只提供信号，首次可成交日从现金开始。权重按预扣卖出成本后的市值计算。 */
function replay(data, now) {
  const { version, start, end, series } = data
  const first = series.BTC[0]?.[0]
  if (version !== 1 || ![start, end, first].every(t => Number.isSafeInteger(t) && t % day === 0) ||
      end > midnight(now) || start > midnight(now) + day || first + 200 * day > Math.min(start - day, end)) {
    throw Error('现货观察账本日期或版本异常')
  }
  for (const s of symbols) {
    const rows = series[s]
    if (rows?.length !== (end - first) / tick) throw Error(s + ' 缺少完整行情')
    for (const [i, row] of rows.entries()) {
      const [t, o, h, l, c, v] = row
      if (row.length !== 6 || t !== first + i * tick || !row.every(Number.isFinite) ||
          l <= 0 || v <= 0 || l > Math.min(o, c) || h < Math.max(o, c)) throw Error(s + ' 四小时行情异常')
    }
  }
  const days = spotDays({ venue: 'binance', end, series })
  const x = days.get(end - day)
  const target = defensive().decide({ x })
  const summary = { start, end, capital, net: capital, ret: 0, ytd: 0, dd: 0, cash: capital,
    weights: {}, target, orders: 0, fills: [] }
  if (end <= start) return summary

  const { net, ret, dd, orders, fills } = runSpot(days, defensive(), start, end, { detail: true })
  const qty = {}
  let cash = capital
  for (const f of fills) {
    const side = f.buy ? 1 : -1
    cash -= side * f.amount
    qty[f.s] = (qty[f.s] ?? 0) + side * f.qty
    if (!f.buy && qty[f.s] * days.get(f.t)[f.s].o < 1e-7) delete qty[f.s]
  }
  let value = cash
  for (const [s, q] of Object.entries(qty)) {
    const amount = q * x[s].c * 0.9995 * 0.999
    summary.weights[s] = amount / net
    value += amount
  }
  if (!(Math.abs(value - net) < 1e-5)) throw Error('现货观察持仓未能对账')
  // 以前一年底同口径的净值为基准，不实际平仓或重置跨年持仓。
  const year = Date.UTC(new Date(end).getUTCFullYear(), 0, 1)
  const base = year <= start ? capital : year === end ? net : runSpot(days, defensive(), start, year).net
  return { ...summary, net, ret, dd, cash, orders, ytd: 100 * (net / base - 1), fills: fills.slice(-8).reverse() }
}

/**
 * 从独立账本恢复。仅在文件不存在时截取本地样本末尾 200 个完整日；
 * 首次启动后的下一 UTC 零点才允许成交。root 是便于隔离测试的目录 URL。
 */
export async function loadWatch(now = Date.now(), root = new URL('./', import.meta.url)) {
  const file = new URL('spot-watch.json', root)
  const text = await read(file)
  if (text !== null) {
    const { data } = JSON.parse(text)
    if (encode(data) !== text) throw Error('现货观察账本校验失败')
    return { file, data, summary: replay(data, now) }
  }
  const seed = JSON.parse(await readFile(new URL('spot-binance.json', root), 'utf8'))
  if (seed.venue !== 'binance' || seed.end % day || seed.end > midnight(now)) throw Error('预热行情来源或日期异常')
  const series = Object.fromEntries(symbols.map(s => [s, seed.series[s].slice(-200 * 6)]))
  const data = { version: 1, start: midnight(now) + day, end: seed.end, series }
  const summary = replay(data, now)
  await save(file, data, null)
  return { file, data, summary }
}

/** 仅补齐 [from,end) 已收盘行情。按整日分页，任一缺口都交给调用方下次重试。 */
async function supplement(s, from, end, fetcher) {
  const rows = []
  for (let a = from; a < end; a += 165 * day) {
    const b = Math.min(a + 165 * day, end)
    const url = `https://data-api.binance.vision/api/v3/klines?symbol=${s}USDT&interval=4h&startTime=${a}&endTime=${b - 1}&limit=1000`
    const res = await fetcher(url, { signal: AbortSignal.timeout(16000) })
    if (!res.ok) throw Error(s + ' 行情 HTTP ' + res.status)
    const page = await res.json()
    if (!Array.isArray(page) || page.length !== (b - a) / tick) throw Error(s + ' 缺少完整行情')
    for (const [i, r] of page.entries()) {
      const t = a + i * tick
      if (r[0] !== t || r[6] !== t + tick - 1) throw Error(s + ' 四小时行情未收盘或时间错位')
      rows.push([t, +r[1], +r[2], +r[3], +r[4], +r[7]])
    }
  }
  return rows
}

/** 串行轮询并返回新账本。同一完整日不请求网络，失败时旧对象和落盘快照保持不变。 */
export async function advanceWatch(book, now = Date.now(), fetcher = fetch) {
  const { file, data: old } = book
  const end = midnight(now)
  if (old.end === end) return book
  if (!(end > old.end && end <= Date.now())) throw Error('现货观察日期越界')
  const series = Object.fromEntries(await Promise.all(symbols.map(async s =>
    [s, old.series[s].concat(await supplement(s, old.end, end, fetcher))])))
  const data = { ...old, end, series }
  const summary = replay(data, now)
  await save(file, data, encode(old))
  return { file, data, summary }
}

/** 只向界面提供快照。收益、回撤用百分数，持仓与目标用权重小数，最近八笔成交按时间倒序。 */
export function watchSummary(book) {
  return structuredClone(book.summary)
}

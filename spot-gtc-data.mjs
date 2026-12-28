import { inflateRawSync, crc32 } from 'node:zlib'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'

const source = 'https://data.binance.vision/data/futures/um/monthly/'
const symbol = 'GTCUSDT'
const from = Date.UTC(2025, 11, 1)
const to = Date.UTC(2026, 11, 1)
const hour = 3600000
const day = 24 * hour

/** 从币安单文件月档读取数字行，解压只在内存完成，校验失败时不接受该月。 */
function rows(zip, header) {
  if (zip.readUInt32LE(0) !== 0x04034b50 || zip.readUInt16LE(8) !== 8) throw Error('月档格式不符')
  const offset = 30 + zip.readUInt16LE(26) + zip.readUInt16LE(28)
  const bytes = inflateRawSync(zip.subarray(offset, offset + zip.readUInt32LE(18)), { maxOutputLength: 1000000 })
  if (crc32(bytes) !== zip.readUInt32LE(14) || bytes.length !== zip.readUInt32LE(22)) throw Error('月档校验失败')
  const lines = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim().split(/\r?\n/)
  if (!lines.shift()?.startsWith(header)) throw Error('月档列名不符')
  return lines.map(line => line.split(',').map(v => v.trim() ? Number(v) : NaN))
}

/** 只读取固定交易对的公开月档，短暂失败最多重试两次，不从其他市场补点。 */
async function archive(file, header, base = source) {
  for (let i = 0; i < 3; i++) {
    try {
      const response = await fetch(base + file + '.zip', { signal: AbortSignal.timeout(18000) })
      if (!response.ok) throw Error('HTTP ' + response.status)
      return rows(Buffer.from(await response.arrayBuffer()), header)
    } catch (error) {
      if (i === 2) throw Error(file + ' ' + (error.cause?.code || error.message))
      await wait(800 * (i + 1))
    }
  }
}

const bars = [], marks = [], fees = [], jobs = []
// 日线多取一个月给流动性限额预热。标记价是指数估值，不从它读取成交额。
for (let t = Date.UTC(2025, 10, 1); t < to;) {
  const month = new Date(t)
  const label = month.toISOString().slice(0, 7)
  const priceHeader = 'open_time,open,high,low,close,volume,close_time,quote_volume,'
  jobs.push(async () => {
    const data = await archive(`klines/${symbol}/1d/${symbol}-1d-${label}`, priceHeader)
    for (const r of data) if (r[0] >= from - 20 * day) bars.push([r[0], r[1], r[4], r[7]])
  })
  if (t >= from) {
    jobs.push(async () => {
      const data = await archive(`markPriceKlines/${symbol}/1h/${symbol}-1h-${label}`, priceHeader)
      for (const r of data) marks.push([r[0], r[1], r[2], r[4]])
    })
    jobs.push(async () => {
      const data = await archive(`fundingRate/${symbol}/${symbol}-fundingRate-${label}`, 'calc_time,funding_interval_hours,last_funding_rate')
      fees.push(...data)
    })
  }
  t = month.setUTCMonth(month.getUTCMonth() + 1)
}

// 限制并发，全部返回后分组排序，防止不同月份乱序。
await Promise.all(Array.from({ length: 4 }, async () => {
  while (jobs.length) await jobs.shift()()
}))
fees.sort((a, b) => a[0] - b[0])
for (const [series, start, step] of [[bars, from - 20 * day, day], [marks, from, hour]]) {
  // 月档偶有缺行，只允许按相同合约、相同数据类型从官方日档补回，并再次核对完整性。
  const known = new Set(series.map(r => r[0]))
  const missing = new Set()
  for (let t = start; t < to; t += step) if (!known.has(t)) missing.add(new Date(t).toISOString().slice(0, 10))
  if (missing.size > 10) throw Error('GTC 价量缺口过多 ' + step + ' ' + [...missing].slice(0, 5))
  for (const date of missing) {
    const key = step === day ? 'klines/GTCUSDT/1d/GTCUSDT-1d-' : 'markPriceKlines/GTCUSDT/1h/GTCUSDT-1h-'
    const extra = await archive(key + date, 'open_time,open,high,low,close,', source.replace('monthly', 'daily'))
    for (const r of extra) if (!known.has(r[0])) series.push(step === day ? [r[0], r[1], r[4], r[7]] : [r[0], r[1], r[2], r[4]])
    console.log('GTC 日档复核', date)
  }
  series.sort((a, b) => a[0] - b[0])
  const bad = series.findIndex(([t, ...a], i) => t !== start + i * step || !a.every(x => Number.isFinite(x) && x > 0))
  if (series.length !== (to - start) / step || bad !== -1) throw Error('GTC 价量序列异常 ' + step + ' ' + series.length + ' ' + bad + ' ' + series[bad])
}
// 切换结算频率时按每笔实际间隔验证。保留交易所原始毫秒戳，估值时再对齐整点。
let previous = from - 8 * hour
for (const [raw, n, rate] of fees) {
  const t = Math.round(raw / hour) * hour
  if (Math.abs(raw - t) > 60000 || ![1, 4, 8].includes(n) || t !== previous + n * hour ||
      !Number.isFinite(rate) || Math.abs(rate) > 0.1) throw Error('资金费率序列异常 ' + raw)
  previous = t
}
if (previous !== to - 4 * hour) throw Error('缺少最后的资金费率')
const file = new URL('spot-gtc.json', import.meta.url)
const body = JSON.stringify({ source, symbol, from, to, bars, marks, fees }) + '\n'
// 固定历史文件仅首次创建。再跑下载时必须和本地快照完全一致，不能静默覆盖。
try {
  await writeFile(file, body, { encoding: 'utf8', flag: 'wx' })
} catch (error) {
  if (error.code !== 'EEXIST') throw error
}
if (await readFile(file, 'utf8') !== body) throw Error('GTC 快照与月档不一致')
console.log('GTC 已核对日线、小时标记价、资金费率', bars.length, marks.length, fees.length)

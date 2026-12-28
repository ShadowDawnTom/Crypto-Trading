import { assets, hour, universe } from './assets.mjs'
import { setTimeout as delay } from 'node:timers/promises'

const frames = { q: ['15m', hour / 4, 673], h: ['1h', hour, 721], f: ['4h', 4 * hour, 540] }

/**
 * 只访问公开 USDT 现货 K 线。返回按开盘毫秒排序的 OHLC，保留收盘标记。
 * 短时间的限流或连接中断重试一次。坏点和重复点都不能用于模拟成交。
 */
async function candles(symbol, interval, query) {
  const params = new URLSearchParams({ currency_pair: symbol + '_USDT', interval, ...query })
  for (let attempt = 0; attempt <= 1; attempt++) {
    try {
      const res = await fetch('https://api.gateio.ws/api/v4/spot/candlesticks?' + params, {
        signal: AbortSignal.timeout(8500)
      })
      if (!res.ok) throw Error('Gate HTTP ' + res.status)
      const data = await res.json()
      if (!Array.isArray(data) || !data.length) throw Error('缺少 K 线')
      const rows = data.map(r => {
        const [t, volume, c, h, l, o] = r.slice(0, 6).map(Number)
        const flag = String(r.at(-1))
        if (!Number.isSafeInteger(t) || ![o, h, l, c].every(n => Number.isFinite(n) && n > 0) ||
            h < Math.max(o, c) || l > Math.min(o, c) || !Number.isFinite(volume) ||
            !['true', 'false'].includes(flag)) throw Error('K 线数据异常')
        return { t: t * 1000, bar: [o, h, l, c], volume, closed: flag === 'true', traded: volume > 0 }
      })
      return rows.sort((a, b) => a.t - b.t)
    } catch (error) {
      if (attempt) throw Error(symbol + '/' + interval + ' ' + (error.cause?.code || error.message))
      await delay(400)
    }
  }
}

// 限制并发，避免手机和桌面同时打开时重复冲击上游。
async function pool(jobs) {
  const pending = jobs.slice()
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (pending.length) await pending.shift()()
  }))
}

/**
 * 取指定周期已确认的连续收盘价，end 是最后收盘时刻。仅 15m 记录未收盘的最新价。
 * 小时级保留所有已拉取的 OHLC，供拖动和技术指标使用。缺口直接报错，不用前值填充。
 */
async function frame(symbol, key, now, previous) {
  const [interval, ms, size] = frames[key]
  const end = Math.floor(now / ms) * ms
  if (previous?.end === end && key !== 'q' && previous.bars?.length === size) return previous
  const reuse = key === 'q' && previous?.end === end && previous.closes.length === size
  const rows = await candles(symbol, interval, { limit: reuse ? 2 : size + 2 })
  const latest = rows.at(-1)
  const current = latest.t === end && !latest.closed
  if (reuse && current) return { ...previous, last: latest.bar[3] }
  const finished = rows.filter(r => r.closed && r.t < end).slice(-size)
  if (finished.length !== size || finished.some((r, i) => r.t !== end - (size - i) * ms)) {
    throw Error(symbol + '/' + interval + ' 收盘数据不完整')
  }
  const closes = finished.map(r => r.bar[3])
  if (key === 'q') {
    return { end, closes, last: current ? latest.bar[3] : closes.at(-1),
      idle: finished.map((r, i) => r.traded ? -1 : i).filter(i => i !== -1) }
  }
  return { end, closes, bars: finished.map(r => r.bar), volume: finished.map(r => r.volume),
    idle: finished.map((r, i) => r.traded ? -1 : i).filter(i => i !== -1) }
}

/**
 * 同一次抓取统一截点。个别币失败则摘掉该币，基准币或多数市场失败则保留旧快照。
 * 只有成功返回的整批数据可以替换缓存。
 */
export async function market(previous) {
  const at = Date.now()
  const markets = {}
  const errors = []
  await pool(assets.map(({ symbol }) => async () => {
    const item = {}
    try {
      for (const key of Object.keys(frames)) item[key] = await frame(symbol, key, at, previous?.markets[symbol]?.[key])
      markets[symbol] = item
    } catch (error) {
      errors.push(error.message)
    }
  }))
  if (errors.length) console.warn('未更新', errors.join(' · '))
  if (!markets.BTC || !markets.ETH || !markets.SOL || errors.length >= assets.length / 2) {
    throw Error('基准或多组行情不可用')
  }
  return { at, markets }
}

/**
 * 下载 [start,end) 区间的 4H 或 1H 模拟数据。按 UTC 对齐四币，任何一根不完整都停止。
 * live 仅允许末根为当前未收盘数据，交易时只用它的开盘价。
 */
export async function history(start, end, live = false, interval = '4h') {
  if (interval !== '4h' && interval !== '1h') throw Error('不支持的模拟周期')
  const step = interval === '4h' ? 4 * hour : hour
  if (start % step || end % step || start >= end) throw Error('模拟时间范围无效')
  const result = Array.from({ length: (end - start) / step }, (_, i) => ({ t: start + i * step }))
  const jobs = []
  for (const symbol of universe) {
    for (let from = start; from < end; from += 900 * step) {
      const until = Math.min(end, from + 900 * step)
      jobs.push(async () => {
        const rows = await candles(symbol, interval, { from: from / 1000, to: Math.min(Math.floor(Date.now() / 1000), until / 1000 - 1) })
        for (const { t, bar, closed, traded } of rows) {
          if (t < from || t >= until) continue
          const item = result[(t - start) / step]
          if (!item || item[symbol] || (t !== end - step || !live) && (!closed || !traded)) {
            throw Error(symbol + ' 异常时段 ' + new Date(t).toISOString())
          }
          item[symbol] = bar
        }
      })
    }
  }
  await pool(jobs)
  const missing = result.find(row => universe.some(s => !row[s]))
  if (missing) throw Error('共同历史缺失 ' + new Date(missing.t).toISOString())
  return result
}

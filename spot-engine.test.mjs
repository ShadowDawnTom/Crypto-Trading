import test from 'node:test'
import assert from 'node:assert/strict'
import { runSpot, spotDays } from './spot-engine.mjs'

const day = 86400000
const from = Date.UTC(2024, 0, 1)
const capital = 1_000_000
const buy = 1.0005 * 1.001
const sell = 0.9995 * 0.999
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} ≠ ${b}`)

// 固定四天前置行情。只改变指定的开收盘，避免用真实行情推测成交结果。
function market(count = 3) {
  const days = new Map()
  for (let i = -4; i < count; i++) {
    const t = from + i * day
    const row = { t, o: 100, h: 100, l: 100, c: 100, v20: 1e9, volume: 1e9 }
    days.set(t, { BTC: { ...row }, ETH: { ...row } })
  }
  return days
}

test('仅用前两日收盘决策，首日开仓，null 保持，空目标按开盘价清仓', () => {
  const days = market()
  Object.assign(days.get(from).BTC, { h: 110, c: 110 })
  Object.assign(days.get(from + day).BTC, { o: 110, h: 120, c: 120 })
  Object.assign(days.get(from + 2 * day).BTC, { o: 102, h: 102, l: 60, c: 60 })
  const seen = []
  const system = { decide({ t, x, y }) {
    assert.equal(x.BTC.t, t - day)
    assert.equal(y.BTC.t, t - 2 * day)
    seen.push(x.BTC.c)
    return t === from ? { BTC: 0.5 } : t === from + day ? null : {}
  } }
  const r = runSpot(days, system, from, from + 3 * day)
  assert.deepEqual(seen, [100, 110, 120])
  const cash = capital - 500000 * buy
  near(r.minCash, cash)
  near(r.net, cash + 510000 * sell)
  near(r.dd, 100 * (r.net / (cash + 600000) - 1))
  assert.equal(r.curve.length, 4)
  assert.equal(r.curve[0], 0)
  near(r.curve[1], 100 * ((cash + 550000) / capital - 1))
  near(r.curve.at(-1), r.ret)
  near(r.ret, 100 * (r.net / capital - 1))
})

test('期末估值扣双边滑点和手续费，压力测试将两项成本一起加倍', () => {
  const days = market(1)
  const system = { decide: () => ({ BTC: 0.5 }) }
  for (const cost of [1, 2]) {
    const r = runSpot(days, system, from, from + day, { cost })
    const spent = 500000 * (1 + 0.0005 * cost) * (1 + 0.001 * cost)
    const received = 500000 * (1 - 0.0005 * cost) * (1 - 0.001 * cost)
    near(r.net, capital - spent + received)
    near(r.dd, r.ret)
    assert.ok(r.ret < 0)
  }
})

test('额外延迟一天也适用于首次开仓，不赚取首日涨幅', () => {
  const days = market(2)
  Object.assign(days.get(from).BTC, { h: 150, c: 150 })
  Object.assign(days.get(from + day).BTC, { o: 150, h: 150, l: 150, c: 150 })
  const system = { decide: ({ t }) => t === from ? { BTC: 0.5 } : null }
  const r = runSpot(days, system, from, from + 2 * day, { delay: 1 })
  assert.deepEqual(r.curve.slice(0, 2), [0, 0])
  near(r.net, capital - 500000 * buy + 500000 * sell)
  near(r.exposure, r.peakExposure / 2)
})

test('只按前一日已知的 20 日均额限量，不按当日最终成交额调整开盘订单', () => {
  const days = market(1)
  days.get(from - day).BTC.v20 = 10_000_000
  days.get(from).BTC.volume = 1
  const system = { decide: () => ({ BTC: 0.5 }) }
  const r = runSpot(days, system, from, from + day)
  near(r.minCash, capital - 100000 * buy)
  near(r.net, capital - 100000 * buy + 100000 * sell)
  near(r.peakExposure, 100 * 100000 / (r.minCash + 100000))
})

test('原始行情出现零成交时停止研究，不能使用虚构开盘价', () => {
  const data = { venue:'gate', end:from+day, series:{ BTC:[[from,100,100,100,100,0]] } }
  assert.throws(()=>spotDays(data),/零成交/)
})

test('满仓轮动先卖后买，以可用现金支付费用，不融资或超出 100% 仓位', () => {
  const system = { decide: ({ t }) => t === from ? { BTC: 1 } : { ETH: 1 } }
  const r = runSpot(market(2), system, from, from + 2 * day)
  near(r.net, capital * (sell / buy) ** 2)
  near(r.peakExposure, 100)
  near(r.exposure, 100)
  assert.ok(r.minCash >= -1e-6)
})

test('换仓遇到旧仓卖出限额，不能用预留现金补足新仓', () => {
  const days = market(2)
  days.get(from).BTC.v20 = 100000
  const system = { decide: ({ first }) => first ? { BTC: 0.6 } : { ETH: 0.6 } }
  const run = runSpot(days,system,from,from+2*day,{detail:true})
  assert.ok(run.peakExposure<60.1 && run.minCash>390000)
  assert.ok(run.fills.at(-1).s==='ETH' && run.fills.at(-1).amount<=1000)
})

test('拒绝做空、非有限权重和超额配置，延迟执行也不能跳过校验', () => {
  const days = market(1)
  for (const weights of [{ BTC: -0.1 }, { BTC: NaN }, { BTC: Infinity }, { BTC: 0.7, ETH: 0.4 }]) {
    for (const delay of [0, 1]) {
      assert.throws(() => runSpot(days, { decide: () => weights }, from, from + day, { delay }), /权重|仓位/)
    }
  }
})

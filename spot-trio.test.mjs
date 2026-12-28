import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { day } from './spot-engine.mjs'
import { pool } from './spot-rules.mjs'
import { turnRow } from './spot-turns.mjs'
import { traded, startTrio, updateTrio, liveScore, trioView } from './spot-trio.mjs'

// 只读冻结的公开样本与回测结果，不加载或写入运行中的账户。
const load = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'))
const q = load('spot-report.json').turns
const t = q.end
const start = startTrio(q, load('spot-binance.json'), load('spot-headlines.json'), t)
const sum = values => values.reduce((a,b) => a + b, 0)
const near = (a,b) => assert.ok(Math.abs(a - b) < 1e-7, `${a} ≠ ${b}`)
const buy = 1.0005 * 1.001
const sell = 0.9995 * 0.999

test('历史终点只延续信号，三个名额独立选择，首次目标与冻结报告一致', () => {
  const { book, x, news } = start
  assert.equal(t, Date.UTC(2026,11,26))
  assert.equal(book.decided, t - day)
  assert.ok(Object.values(x).every(row => row.t === t - day))
  assert.deepEqual(turnRow(x,news), q.latest)
  assert.deepEqual(book.accounts.map(a => a.name), ['效率四币','多规则组合','跌深修复'])
  assert.deepEqual(book.accounts.map(a => a.seed), [333333.33,333333.33,333333.34])
  assert.deepEqual(book.accounts.map(a => a.history.annual), [14.634534,14.607261,12.730812])
  const selected = q.selected.map(i => q.list[i])
  const rules = [[q.precision.rule], selected, [selected[0]]]
  const prices = Object.fromEntries(traded.map(s => [s,x[s].c]))
  const first = updateTrio(book,{ at:t, prices, x, news })
  const view = trioView(first)
  for (const [i,a] of first.accounts.entries()) {
    assert.deepEqual(a.configs, rules[i].map(r => r.cfg))
    assert.deepEqual(a.states.map(r => r.active), rules[i].map(r => r.current.active))
    assert.equal(a.cash, a.seed)
    assert.equal(a.orders, 0)
  }
  // 通道信号已经开启，但没有通过单币趋势筛选的资产，不能据此推断已持仓。
  assert.deepEqual(view.accounts.map(a => [a.active,a.count]), [[0,1],[1,10],[0,1]])
  assert.deepEqual(view.signal.targets, [{},{},{}])
  assert.equal(view.net, 1_000_000)
  assert.equal(view.missed, 0)
  assert.throws(() => startTrio(q,{end:t},null,t-1), /样本日期/)
})

// 合成账户沿用真实本金和字段，用单币季度趋势隔离仓位限制、新闻门槛与连续确认。
function blank(confirm = 1) {
  const book = structuredClone(start.book)
  for (const a of book.accounts) {
    a.configs = [{ family:1, basket:0, confirm, hedge:0, size:0.2, news:0 }]
    a.states = [{ active:false, streak:0 }]
    a.budget = 1
    a.limit = '常规'
  }
  return book
}

function quote(i, price = 100, strong = true, v20 = 1e9) {
  const at = t + i * day + 60000
  const row = { t:t + (i - 1) * day, c:strong ? 120 : 80, ma50:100, ma100:100,
    ret30:0.1, vol20:0.2, vol60:0.2, v20 }
  const x = Object.fromEntries([...pool,'PAXG'].map(s => [s,{...row}]))
  const prices = Object.fromEntries(traded.map(s => [s,price]))
  return { at, prices, x, news:{ at:at - 1, score:1 } }
}

test('三账户共享同币 1% 额度，按当前报价成交，日内只盯市，清仓后逐笔核对现金和成本', () => {
  const initial = blank()
  const first = updateTrio(initial, quote(0,100,true,3e6))
  const fills = first.accounts.map(a => a.fills[0])
  near(sum(fills.map(f => f.qty * 100)), 30000)
  near(first.net, 1e6 - 30000 * (buy - 1))
  assert.equal(initial.signals.length, 0)
  const mark = { ...quote(0,110,false), at:first.at + 1 }
  const second = updateTrio(first,mark)
  near(second.net, first.net + 3000)
  assert.equal(second.days.length, 1)
  assert.equal(second.signals.length, 1)
  assert.deepEqual(second.accounts.map(a => a.orders), [1,1,1])
  assert.throws(() => updateTrio(second,mark), /报价/)
  const closed = updateTrio(second,quote(1,110,false))
  near(closed.net, 1e6 - 30000 * buy + 33000 * sell)
  for (const a of closed.accounts) {
    const [entry,exit] = a.fills
    near(entry.price, 100 * 1.0005)
    near(entry.amount, entry.qty * 100 * buy)
    near(exit.amount, exit.qty * 110 * sell)
    near(a.cash, a.seed - entry.amount + exit.amount)
    near(a.fees, (buy - 1) * entry.qty * 100 + (1 - sell) * exit.qty * 110)
    near(a.net, a.cash)
    assert.deepEqual(a.pos, {})
    assert.deepEqual([a.closed,a.won], [1,1])
  }
})

test('相反方向也共享总额度，未卖出的持仓不能算作已经平仓', () => {
  const book = blank()
  book.accounts[0].configs[0].family = 0
  const open = quote(0,100,false)
  Object.assign(open.x.BTC,{ma200:60,ret90:0.1})
  const first = updateTrio(book, open)
  const next = quote(1,100,true,3e6)
  Object.assign(next.x.BTC,{ma200:150,ret90:-0.1})
  const second = updateTrio(first, next)
  const fills = second.accounts.map(a => a.fills.at(-1))
  assert.deepEqual(fills.map(f => f.buy), [false,true,true])
  near(sum(fills.map(f => f.qty * 100)), 30000)
  assert.ok(second.accounts[0].pos.BTC.qty > 0)
  assert.equal(second.accounts[0].closed, 0)
})

test('断档重置连续确认，不补单，第三个完整信号日才开仓', () => {
  let book = updateTrio(blank(3),quote(0))
  book = updateTrio(book,quote(1))
  const paused = updateTrio(book,{ ...quote(2), news:null })
  assert.equal(paused.decided, t + day)
  book = updateTrio(paused,quote(4))
  assert.equal(book.missed, 2)
  assert.deepEqual(book.accounts[0].states, [{active:false,streak:1}])
  book = updateTrio(book,quote(5))
  assert.equal(book.accounts[0].orders, 0)
  book = updateTrio(book,quote(6,97))
  assert.deepEqual(trioView(book).accounts.map(a => a.active), [1,1,1])
  assert.equal(book.accounts[0].fills[0].at, quote(6).at)
  near(book.accounts[0].fills[0].price, 97 * 1.0005)
})

test('消息只取前三日和截至本次决策可见的利率决议，拒绝缺日与未来快照', () => {
  const days = [0,1,2,3].map(n => ({ t:t - n * day, up:n ? 1 : 100, down:0, total:100 }))
  const feed = { ok:true, at:t, days, fed:{at:t,bp:25} }
  assert.deepEqual(liveScore(feed,t), { up:3, down:0, bp:25, score:2, at:t, articles:300 })
  assert.equal(liveScore({...feed,fed:{at:t - 30 * day,bp:25}},t).score, 3)
  assert.throws(() => liveScore({...feed,days:days.slice(0,3)},t))
  assert.throws(() => liveScore({...feed,at:t - day - 1},t))
  assert.throws(() => liveScore({...feed,at:t + day},t))
  assert.throws(() => liveScore({...feed,fed:{at:t + 1,bp:25}},t))
  const row = quote(0)
  assert.throws(() => updateTrio(blank(), {...row,news:{score:1,at:row.at + 1}}))
  row.x.BTC.t = t
  assert.throws(() => updateTrio(blank(),row))
})

test('同一中性新闻仅阻止正面确认，信号关闭仍能持有符合条件的黄金', () => {
  const book = blank()
  for (const [i,a] of book.accounts.entries()) Object.assign(a.configs[0], {news:i,hedge:1})
  const data = quote(0)
  data.news.score = 0
  const view = trioView(updateTrio(book,data))
  assert.deepEqual(view.accounts.map(a => a.active), [1,1,0])
  assert.deepEqual(view.signal.targets, [{BTC:0.2},{BTC:0.2},{PAXG:0.2}])
  assert.ok(view.accounts[2].held.PAXG > 0)
})

test('缺少成交额或有效价格时不修改原始账本，缺决策资料仍可盯市', () => {
  const held = updateTrio(blank(),quote(0))
  const snapshot = structuredClone(held)
  const bad = quote(1,80,false)
  delete bad.prices.PAXG
  assert.throws(() => updateTrio(held,bad))
  assert.throws(() => updateTrio(held,quote(1,80,false,0)))
  assert.deepEqual(held,snapshot)
  const next = updateTrio(held,{...quote(1,80,false), x:null})
  near(next.net, held.net - 40000)
  near(next.dd, 100 * (next.net / 1e6 - 1))
  assert.equal(next.signals.length, 1)
})

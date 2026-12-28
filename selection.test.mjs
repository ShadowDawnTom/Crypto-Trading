import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { basket, research } from './selection.mjs'
import { advance, backtest, valueBook } from './portfolio.mjs'
import { simulation } from './simulation.mjs'

const load = name => JSON.parse(readFileSync(new URL(name,import.meta.url),'utf8'))
const bars = load('history.json')
const early = load('validation.json')
const reserve = load('reserve.json')
const four = 14400000

test('固定三套均通过 Gate 四段筛查，独立检验保留亏损年份和压力成本', () => {
  const result = research(bars,early,reserve)
  assert.equal(result.rows.length,9)
  assert.deepEqual(result.rows.filter(s=>s.passed).map(s=>s.id).sort(),[...basket].sort())
  const [tail,full,,external,first] = result.runs
  assert.equal(tail.end-tail.start,180 * 6 * four)
  assert.equal(full.rolling.count,551)
  assert.equal(full.rolling.positive,334)
  assert.ok(external.end <= early[0].t)
  assert.equal(external.stress,backtest(reserve,basket,true,true).ret)
  assert.ok(external.ret > 0 && external.stress < 0 && first.ret < 0)
  assert.throws(()=>research(bars,early,bars))
  assert.throws(()=>backtest([...bars,{t:Date.now()}],basket,true))
  const report = { research:result,comparison:[{runs:[full,full]},{runs:[tail]}] }
  const { html,chart } = simulation({report},'research')
  assert.match(html,/跨交易所验证/)
  assert.ok(chart.lines.every(l=>l.values.length === 731))
})

test('新模拟不倒填收益，停机补算与相同起点历史回测按分对账', () => {
  // 使用非调仓时段开账。第一根必须空仓，之后逐笔按下一根开盘执行。
  const start = bars[150].t
  const initial = advance(null,bars.slice(29,151),basket,start+60000,true)
  assert.equal(initial.trades.length,0)
  assert.ok(initial.accounts.every(a=>a.guard && a.cash === a.capital))
  const segment = bars.slice(0,390)
  const last = segment.at(-1)
  const restored = advance(JSON.parse(JSON.stringify(initial)),segment,basket,last.t+60000,true)
  const actual = valueBook(restored,last,last.t+four)
  const expected = backtest(segment,basket,true)
  assert.ok(actual.count > 0)
  assert.equal(actual.net.toFixed(2),expected.net.toFixed(2))
  assert.equal(actual.dd.toFixed(6),expected.dd.toFixed(6))
  assert.equal(initial.trades.length,0)
})

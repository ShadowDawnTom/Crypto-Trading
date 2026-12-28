import test from 'node:test'
import assert from 'node:assert/strict'
import { calendar } from './calendar.mjs'

test('宏观日程按时间递增，来源限官方站点，事实与条件影响分列', () => {
  let last = Date.parse('2026-12-26T00:00:00+08:00')
  for (const row of calendar) {
    assert.ok(Number.isSafeInteger(row.at) && row.at > last)
    last = row.at
    assert.equal(row.category, '宏观')
    assert.equal(typeof row.dayOnly, 'boolean')
    assert.ok(row.title && row.summary && row.impact && row.symbols.includes('BTC'))
    const origin = new URL(row.url).origin
    assert.equal(origin, row.source === '美联储' ? 'https://www.federalreserve.gov' : 'https://www.bls.gov')
  }
})

test('美东冬令时的纪要在北京时间次日凌晨，非农与 CPI 在当晚', () => {
  const timed = calendar.filter(row => !row.dayOnly)
  assert.deepEqual(timed.map(row => row.at), [
    '2026-12-31T03:00', '2027-01-05T23:00', '2027-01-08T21:30', '2027-01-13T21:30',
    '2027-01-14T21:30', '2027-02-05T21:30', '2027-02-11T21:30'
  ].map(date => Date.parse(date + ':00+08:00')))
})

test('八次暂定会议保留美东日期，10 月专题会议不标为议息', () => {
  const meetings = calendar.filter(row => row.dayOnly)
  assert.deepEqual(meetings.map(row => row.at), [
    '01-27', '03-17', '04-28', '06-09', '07-28', '09-15', '10-27', '11-17'
  ].map(day => Date.parse('2027-' + day + 'T12:00:00+08:00')))
  assert.match(meetings[6].title, /政策战略/)
  assert.doesNotMatch(meetings[6].title, /利率决议/)
  assert.equal(meetings.filter(row => row.title.includes('利率决议')).length, 7)
})

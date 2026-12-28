import { assets } from './assets.mjs'
import { technical } from './technical.mjs'
import { coinIcon } from './coins.mjs'
import { tabs, info, delta, fmt, price, stamp, icon } from './ui.mjs'

const value = n => Number.isFinite(n) ? fmt(n) : '—'
const dir = n => n > 0 ? '偏多' : n < 0 ? '偏空' : '中性'
const label = n => `<span class="pill ${n > 0 ? 'positive' : n < 0 ? 'negative' : ''}">${dir(n)}</span>`
const ticker = s => `<span class="asset">${coinIcon(s,23)}<strong>${s}</strong></span>`
const heat = n => n >= 70 ? '超买' : n <= 30 ? '超卖' : n > 55 ? '偏强' : n < 45 ? '偏弱' : '中性'
const band = t => t.close > t.upper ? '上轨外' : t.close < t.lower ? '下轨外' : t.close > t.middle ? '上半区' : t.close < t.middle ? '下半区' : '中轨'

/** 四组指标各一票，均线和布林中轨同源，避免重复计分。分数只反映方向一致性。 */
export function judge(t) {
  const votes = [
    [t.close > t.ema20 && t.ema20 > t.ema60 ? 1 : t.close < t.ema20 && t.ema20 < t.ema60 ? -1 : 0, 'EMA 排列'],
    [Math.sign(t.hist), 'MACD 柱'],
    [t.rsi > 55 ? 1 : t.rsi < 45 ? -1 : 0, 'RSI 动量'],
    [t.adx >= 20 ? Math.sign(t.plusDI - t.minusDI) : 0, 'DMI 方向']
  ]
  const points = votes.reduce((sum, [v]) => sum + v, 0)
  return { points, bias: Math.abs(points) >= 2 ? Math.sign(points) : 0, votes }
}

/** 只用已收盘数据。历史快照、交投不连续、过热或波动过大时保留诊断，但不放入候选。 */
export function scan(data, stocks) {
  const stale = data.offline || Date.now() - data.at > 165000
  return assets.filter(a => (a.group === '美股代币') === stocks).flatMap(a => {
    const market = data.markets[a.symbol]
    if (!market) return []
    const read = f => {
      const t = technical(f.bars, f.volume)
      return t && { ...t, ...judge(t), end: f.end }
    }
    const h = read(market.h)
    const f = read(market.f)
    if (!h || !f) return []
    const conflict = h.bias * f.bias < 0
    const aligned = h.bias && h.bias === f.bias
    const quiet = market.h.idle.some(i => i >= market.h.closes.length - 24)
    const risk = stale ? '历史快照' : quiet ? '成交不连续' : conflict ? '周期分歧' :
      Math.max(h.atrPct, f.atrPct) >= 5 ? '波动较高' :
      [h,f].some(t => t.rsi >= 70 || t.rsi <= 30) ? '动量极端' :
      !aligned ? '等待确认' : f.adx < 20 ? '趋势较弱' : ''
    return [{ ...a, h, f, risk, aligned, strength: Math.abs(h.points + f.points), day:
      (market.h.closes.at(-1) / market.h.closes.at(-25) - 1) * 100 }]
  }).sort((a,b) => Number(!!a.risk) - Number(!!b.risk) || b.strength - a.strength || b.f.adx - a.f.adx)
}

/** 候选分多空两种观察方向，明细保留每个支持、冲突及中性信号。 */
export function scanner(data, state) {
  const list = scan(data, state.pool === 'stocks')
  const frame = state.tf
  const best = list.filter(r => !r.risk).slice(0,3)
  const selected = list.find(r => r.symbol === state.check) || best[0] || list[0]
  const tools = `<div class="tools">${tabs('pool', [['crypto','加密货币'],['stocks','美股代币']], state.pool, 'segment')}
    ${tabs('tf',[['h','1H'],['f','4H']], frame,'segment')}</div>`
  const head = `<div class="page-head"><h1>技术选币${info('scan')}</h1>${tools}</div>`
  if (!selected) return head + '<section class="panel empty">暂无充足的已收盘行情</section>'
  const cards = best.map(r => `<button class="panel pick" data-check="${r.symbol}">
    <span>${ticker(r.symbol)}${label(r.f.bias)}</span>
    <span>1H 与 4H 同向<strong>${r.strength} / 8</strong></span>
    <span>4H 趋势强度 ${fmt(r.f.adx)}<small>24H ${delta(r.day)}</small></span>
  </button>`).join('')
  const t = selected[frame]
  const title = frame === 'h' ? '1H' : '4H'
  const summary = t.votes.map(([v, name]) => `<span>${name} ${label(v)}</span>`).join('')
  const metrics = [
    ['RSI · 14', value(t.rsi), heat(t.rsi)],
    ['布林带 · 20 / 2σ', band(t), '下、中、上轨 ' + [t.lower,t.middle,t.upper].map(price).join(' / ')],
    ['MACD · 12 / 26 / 9', '柱 ' + fmt(t.hist,6), 'DIF ' + fmt(t.dif,6) + '　DEA ' + fmt(t.dea,6)],
    ['KDJ · 9 / 3 / 3', 'K ' + value(t.k), 'D ' + value(t.d) + '　J ' + value(t.j)],
    ['DMI · 14', 'ADX ' + value(t.adx), '+DI ' + value(t.plusDI) + '　−DI ' + value(t.minusDI)],
    ['ATR · 14', price(t.atr), '占收盘价 ' + value(t.atrPct) + '%'],
    ['MA · 20 / 60 / 120', price(t.ma20), price(t.ma60) + ' / ' + price(t.ma120)],
    ['EMA · 20 / 60 / 120', price(t.ema20), price(t.ema60) + ' / ' + price(t.ema120)],
    ['CCI · 20', value(t.cci), '顺势指标'],
    ['Williams %R · 14', value(t.wr), '威廉指标'],
    ['ROC · 12', value(t.roc) + '%', '12 根价格变化率'],
    ['成交额比 · 20', t.volumeRatio == null ? '—' : value(t.volumeRatio) + '×', '相对前 20 根平均成交额']
  ]
  return head + `<div class="scan-picks">${cards || '<section class="panel pad muted">当前没有通过全部过滤条件的标的，下表列出未入选原因。</section>'}</div>
    <section class="panel scan-detail"><div class="panel-head"><h2>${ticker(selected.symbol)}${label(t.bias)}<small>${title} · ${stamp(t.end)} 收盘</small></h2>
      <button class="btn" data-detail="${selected.symbol}">查看均线 ${icon('arrow',14)}</button></div>
      <div class="votes">${summary}<b>${selected.risk || '两周期同向 · 观察候选'}</b></div>
      <div class="metric-grid">${metrics.map(([k,v,n])=>`<div><small>${k}</small><b>${v}</b><small>${n}</small></div>`).join('')}</div>
    </section>
    <section class="panel"><div class="panel-head"><h2>全市场扫描 <span class="count">${list.length}</span></h2><small>${title} 指标 · 点击币种查看详情</small></div>
    <div class="scroll"><table><thead><tr><th>币种</th><th>1H</th><th>4H</th><th>24H 涨跌</th><th>RSI</th><th>布林位置</th><th>MACD 柱</th><th>ADX</th><th>ATR %</th><th>筛选结果</th></tr></thead>
    <tbody>${list.map(r => `<tr class="${r===selected?'selected':''}"><td><button data-check="${r.symbol}">${ticker(r.symbol)}</button></td><td>${label(r.h.bias)}</td><td>${label(r.f.bias)}</td><td>${delta(r.day)}</td>
      <td>${value(r[frame].rsi)}</td><td>${band(r[frame])}</td><td>${fmt(r[frame].hist,6)}</td>
      <td>${value(r[frame].adx)}</td><td>${value(r[frame].atrPct)}%</td><td>${r.risk || label(r.f.bias) + ' 候选'}</td></tr>`).join('')}</tbody></table></div>
      <div class="sim-note muted">候选按两周期信号的一致程度和 4H ADX 排序。方向分数并非胜率，偏空仅作风险观察，不触发模拟下单。</div></section>`
}

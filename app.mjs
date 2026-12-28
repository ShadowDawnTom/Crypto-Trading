import { assets, hour } from './assets.mjs'
import { moving, compare } from './indicators.mjs'
import { coinIcon } from './coins.mjs'
import { plot, focusLine } from './charts.mjs'
import { simulation } from './simulation.mjs'
import { $, icon, info, dot, fmt, signed, price, delta, escape, tabs, time, stamp, spark } from './ui.mjs'

const pages = { market: '强弱看板', ma: '双均线系统', scan: '技术选币', paper: '模拟交易', news: '市场新闻' }
const groups = ['全部', '自选', '主流币', '公链', 'DeFi', '永续 DEX', '美股代币']
const more = ['基础设施', 'RWA', '隐私', 'Meme', 'AI']
const periods = { '4H': 16, '24H': 96, '3D': 288, '7D': 672, '30D': 720 }
const byId = Object.fromEntries(assets.map(a => [a.symbol, a]))
const defaultLines = ['BTC', 'ETH', 'SOL', 'HYPE', 'ZEC', 'LIT', 'PUMP', 'SUI', 'AAVE']
const lineColors = ['#ffbc54', '#ffe197', '#58a2ff', '#73d9ff', '#bf86ff', '#f490e4']
const state = {
  pool: 'crypto', tf: 'h', check: '',
  newsMode:'important', topic:'全部', limit:20,
  group: '全部', rank: 'change', range: '7D', base: 'BTC', sort: 'change', order: -1,
  query: '', symbol: 'BTC', frame: 'h', filter: '全部形态', view: 'spot', allocation:'finalists', full: false,
  spotId:'trio', spotGroup:'checked', spotOrder:'rank', spotCurve:'compare',
  scenario:'reduce', historyChart:'curve', contract:'BTC', trade:null
}
const prefs = {
  theme: 'dark', stars: [], selected: defaultLines, periods: [20, 60, 120], dense: 1, wide: 3
}
let data, rows, chart, draft, busy, timer
let feed, drawNews, loadingNews
let swingReport, drawSwing, swingError, loadingSwing
let spotReport, drawSpot, spotError, loadingSpot
const page = () => Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : 'market'
const symbolName = s => ({ MSTRX: 'MSTRx', NVDAX: 'NVDAx' })[s] || s
const asset = (s, size = 25) => `<span class="asset">${coinIcon(s, size)}<strong>${symbolName(s)}</strong></span>`
const tag = (text, cls = '') => `<span class="pill ${cls}">${text}</span>`
const inMarket = s => Object.hasOwn(byId, s) && byId[s].group !== '美股代币'
const maOptions = () => [prefs.periods, prefs.dense, prefs.wide]

// 本地仅存界面偏好，行情和模拟资金以服务数据为准，旧配置异常时回到安全默认值。
try {
  const p = JSON.parse(localStorage.getItem('cp.v1') || '{}')
  if (p.theme === 'light') prefs.theme = 'light'
  if (Array.isArray(p.stars)) prefs.stars = p.stars.filter(s => Object.hasOwn(byId, s))
  if (Array.isArray(p.selected) && p.selected.length && p.selected.length <= 10 && p.selected.every(inMarket)) prefs.selected = p.selected
  if (Array.isArray(p.periods) && p.periods.length === 3 && p.periods.every((v, i) => Number.isInteger(v) && v > (p.periods[i-1] || 1) && v <= 240) &&
    Number.isFinite(p.dense) && p.dense > 0 && p.dense < p.wide && Number.isFinite(p.wide) && p.wide <= 100) {
    Object.assign(prefs, { periods: p.periods, dense: p.dense, wide: p.wide })
  }
} catch { toast('浏览器偏好不可用，本次使用默认设置') }

function toast(message) {
  // 原生模态框位于最上层，错误提示也必须留在框内才能看见。
  if ($('#modal').open) {
    const alert = $('#modal [role=alert]') || document.createElement('div')
    alert.setAttribute('role', 'alert')
    alert.textContent = message
    $('.dialog-body').append(alert)
    return
  }
  clearTimeout(timer)
  $('#toast').textContent = message
  $('#toast').classList.add('show')
  timer = setTimeout(() => $('#toast').classList.remove('show'), 2500)
}
function save() {
  try { localStorage.setItem('cp.v1', JSON.stringify(prefs)) }
  catch { toast('无法保存偏好，本次会话仍然有效') }
}
function theme() {
  document.documentElement.dataset.theme = prefs.theme
  $('#theme').innerHTML = icon(prefs.theme === 'light' ? 'moon' : 'sun', 20)
}
function groupRows() {
  return rows.filter(r => state.group === '全部' ? inMarket(r.symbol) :
    state.group === '自选' ? prefs.stars.includes(r.symbol) : r.group === state.group)
}

/**
 * 统一比较时段，避免使用各币种长度不同的历史。基准下跌时没成交的 K 线不算抗跌样本。
 * 单独用最新成交价展示报价，涨跌、均线和排名都只采纳收盘数据。
 */
function calculate() {
  const n = periods[state.range]
  const key = state.range === '30D' ? 'h' : 'q'
  const ref = data.markets[state.base][key]
  const baseline = ref.closes.slice(-n - 1)
  return assets.flatMap(a => {
    const m = data.markets[a.symbol]
    if (!m || m[key].end !== ref.end) return []
    const frame = m[key]
    const prices = frame.closes.slice(-n - 1)
    const result = compare(prices, baseline)
    if (!result) return []
    const idle = frame.idle.filter(i => i >= frame.closes.length - n)
    if (idle.some(i => {
      const j = i - (frame.closes.length - n - 1)
      return baseline[j] < baseline[j - 1]
    })) result.defense = null
    const h = moving(m.h.closes, ...maOptions())
    const f = moving(m.f.closes, ...maOptions())
    const bias = [h, f].every(t => t.trend === '多头' && t.position === '上方') ? '多头共振' :
      [h, f].every(t => t.trend === '空头' && t.position === '下方') ? '空头共振' : '观察'
    return [{ ...a, ...result, last: m.q.last, day: (m.q.closes.at(-1) / m.q.closes.at(-97) - 1) * 100,
      idle: idle.length, h, f, bias, hWidth: h.spread, fWidth: f.spread }]
  })
}

function header() {
  const current = page()
  document.title = pages[current] + ' · CoinPulse'
  $('#nav').innerHTML = Object.entries(pages).map(([id, name]) =>
    `<a href="#${id}" ${current === id ? 'aria-current="page"' : ''}>${icon(id, 19)}${name}</a>`).join('')
  $('#refresh').title = current === 'news' ? '重新读取新闻缓存' : '刷新行情'
  $('#refresh').setAttribute('aria-label', $('#refresh').title)
  if (!data) return
  const stale = data.offline || Date.now() - data.at > 165000
  const missing = assets.filter(a => !data.markets[a.symbol]).map(a => a.symbol)
  $('#status').innerHTML = `<span class="connection ${stale ? 'warn' : ''}"><i></i>${stale ? '历史快照' : '行情在线'}</span><time title="${stamp(data.at)}">${time(data.at)}</time>`
  if (current === 'news') {
    $('#notice').innerHTML = ''
    $('#foot').innerHTML = '<span>新闻影响由规则推测，请核对原文。</span><span>北京时间 · 约每 3 分钟采集</span>'
    return
  }
  if (current==='paper' && state.view==='spot') {
    const trio = state.spotId==='trio'
    $('#notice').innerHTML = trio && data.trio?.at && Date.now()-data.trio.at>180000 ? '<p>三策略报价已超过 3 分钟未更新，以下为上次记录。</p>' : ''
    $('#foot').innerHTML = '<span>现货回测与模拟 · 无真实委托</span><span>'+(trio?'北京时间':'UTC')+' · 现金零利息</span>'
    return
  }
  if (current==='paper' && state.view==='swing') {
    $('#notice').innerHTML = ''
    $('#foot').innerHTML = '<span>币安 USDT 永续 · 独立历史回测 · 无真实下单</span><span>UTC · 完整月档</span>'
    return
  }
  $('#notice').innerHTML = [
    stale ? '行情暂未更新，正在显示 ' + stamp(data.at) + ' 的快照。模拟盘等待新行情。' : '',
    missing.length ? '数据不完整，已暂时排除 ' + missing.join('、') : '',
    current === 'paper' && !stale && data.paused ? '模拟盘等待完整的 4H 行情，暂不推进。' : ''
  ].filter(Boolean).map(t => `<p>${t}</p>`).join('')
  const ref = data.markets[state.base]
  const end = state.range === '30D' ? ref.h.end : ref.q.end
  $('#foot').innerHTML = `<span>Gate 现货 · USDT　${current === 'market' ? '统计截至 ' + stamp(end) + ' 收盘' : current === 'paper' ? '本地模拟 · 无真实下单' : '仅使用已收盘 K 线'}</span><span>本地时间 · 行情每分钟更新</span>`
}

const expand = () => `<button class="icon" data-full aria-label="${state.full ? '退出放大' : '放大图表'}">${icon(state.full ? 'shrink' : 'expand')}</button>`
function selectedRows() {
  const group = groupRows()
  return state.group === '全部' ? prefs.selected.map(s => group.find(r => r.symbol === s)).filter(Boolean) : group.slice(0, 10)
}

function marketPage() {
  const selected = selectedRows()
  const long = state.range === '30D'
  chart = {
    end: data.markets[state.base][long ? 'h' : 'q'].end, interval: long ? hour : hour / 4, tags: true,
    lines: selected.map(r => ({ name: r.symbol, values: r.series, color: r.color }))
  }
  const base = state.base
  return `<div class="page-head">
    <h1>相对强弱${info('relative')}</h1>
    <div class="tools">
      <button class="btn benchmark" data-open="base"><span class="muted">基准</span>${asset(base, 19)}${icon('down', 15)}</button>
      ${tabs('range', Object.keys(periods).map(s => [s, s]), state.range, 'segment')}
    </div>
  </div>
  <div class="grid-layout">
    <section class="panel chart-panel ${state.full ? 'full' : ''}">
      <div class="panel-head"><h2>涨跌幅对比 <small class="unit">${long ? '1H' : '15m'}</small></h2>
        <div class="actions">${state.full ? tabs('range', Object.keys(periods).map(s => [s,s]), state.range, 'segment') : ''}
        <button class="btn add" data-open="compare">${icon('plus', 16)}添加币种</button><i class="divider"></i>${expand()}</div>
      </div>
      <div class="legend">${selected.map(r => `<button data-focus="${r.symbol}" aria-pressed="false">${dot(r.color)}${symbolName(r.symbol)}</button>`).join('')}</div>
      <div class="plot" id="plot" aria-label="区间累计涨跌幅折线图">${selected.length ? '' : '<div class="empty">点击行情表里的星标添加自选</div>'}</div>
    </section>
    ${ranking()}
  </div>${marketTable(false)}`
}

/** 榜单始终在同一个板块里排序。抗跌表现为基准下跌期间的复合收益差。 */
function ranking() {
  const defensive = state.rank === 'defense'
  const list = groupRows().filter(r => !defensive || (r.symbol !== state.base && r.defense !== null))
    .sort((a, b) => b[state.rank] - a[state.rank]).slice(0, 8)
  return `<section class="panel ranking">
    <div class="rank-tabs">${tabs('rank', [['change', icon('hot', 17) + '强势榜'], ['defense', icon('shield', 17) + '抗跌榜']], state.rank)}${info('rank')}</div>
    <div class="rank-grid rank-header"><span>#</span><span>币种</span><span>走势</span><span>${defensive ? '抗跌值 (pp)' : state.range + ' 涨跌幅'}</span></div>
    <div class="rank-list">${list.map((r,i) => `<button class="rank-grid" data-pick="${r.symbol}" title="在图中查看 ${symbolName(r.symbol)}">
      <i>${i + 1}</i>${asset(r.symbol, 24)}${spark(r.series, 76, 26)}${delta(r[state.rank], defensive ? '' : '%')}</button>`).join('') || '<div class="empty">暂无可比较样本</div>'}</div>
  </section>`
}

function groupTabs() {
  const other = more.includes(state.group)
  return `<div class="group-tabs">${tabs('group', groups.slice(0, -1).map(g => [g, (g === '自选' ? icon('star', 15) : '') + g]), state.group)}
    <button class="${other ? 'active' : ''}" data-open="more">${other ? state.group : '更多'}${icon('down', 13)}</button><i class="divider"></i>
    <button class="${state.group === '美股代币' ? 'active' : ''}" data-group="美股代币">美股代币</button></div>`
}

function marketTable(ma) {
  return `<section class="panel list-panel">
    <div class="panel-head table-tools"><h2>${ma ? '均线扫描' : '币种行情'}<span class="count">${groupRows().length}</span></h2>
      ${groupTabs()}
      <div class="tools">
        ${ma ? `<button class="btn" data-open="filter">${state.filter}${icon('down', 14)}</button>` : ''}
        <label class="search">${icon('search', 17)}<input type="search" aria-label="搜索币种" placeholder="搜索币种" value="${escape(state.query)}" id="search"><kbd>/</kbd></label>
      </div>
    </div>
    <div id="table" class="scroll">${tableBody(ma)}</div>
  </section>`
}

function tableBody(ma) {
  const query = state.query.trim().toLowerCase()
  const list = groupRows().filter(r => (r.name + ' ' + r.symbol).toLowerCase().includes(query) &&
    (!ma || state.filter === '全部形态' || [r.h.phase, r.f.phase, r.bias].includes(state.filter)))
  const columns = ma ? [['symbol', '币种'], ['last', '最新价 (USDT)'], ['hWidth', '1H 形态 / 带宽'], ['', '1H 收盘位置'], ['fWidth', '4H 形态 / 带宽'], ['', '4H 收盘位置'], ['bias', '双周期判断']] :
    [['symbol', '币种'], ['group', '板块'], ['last', '最新价 (USDT)'], ...(state.range === '24H' ? [] : [['day', '24H 涨跌幅']]),
      ['change', state.range + ' 涨跌幅'], ['excess', '相对 ' + state.base + ' (pp)'], ['defense', '抗跌值 (pp)'], ['drawdown', '最大回撤'], ['', state.range + ' 走势']]
  const key = state.sort
  list.sort((a,b) => a[key] == null ? 1 : b[key] == null ? -1 : state.order * (typeof a[key] === 'string' ? a[key].localeCompare(b[key]) : a[key] - b[key]))
  return `<table><thead><tr>${columns.map(([k,label]) => `<th>${k ? `<button data-sort="${k}" class="${key === k ? 'sorted' : ''}">${label}${key === k ? icon('down',14).replace('glyph', state.order === -1 ? 'glyph' : 'glyph flip') : icon('sort', 14)}</button>` : label}</th>`).join('')}<th></th></tr></thead>
    <tbody>${list.map(r => {
      const s = r.symbol
      const starred = prefs.stars.includes(s)
      return `<tr class="${ma && state.symbol === s ? 'selected' : ''}" data-row="${s}">
        <td><div class="coin-cell"><button class="icon star ${starred ? 'marked' : ''}" data-star="${s}" aria-label="${starred ? '移除自选' : '添加自选'} ${s}">${icon('star',16)}</button>
          <button data-pick="${s}" title="${r.name}">${asset(s, 27)}</button>${r.idle ? `<small class="warn" title="区间内 ${r.idle} 根无成交">!</small>` : ''}</div></td>
        ${ma ? `<td>${price(r.last)}</td>${[r.h,r.f].map(t => `<td>${phase(t)}　${fmt(t.spread)}%</td><td>${t.position} · ${t.trend}</td>`).join('')}<td>${biasTag(r.bias)}</td>` :
          `<td><span class="sector">${r.group}</span></td><td>${price(r.last)}</td>${state.range !== '24H' ? `<td>${delta(r.day)}</td>` : ''}
          <td>${delta(r.change)}</td><td>${delta(r.excess, '')}</td><td>${delta(r.defense, '')}</td><td>${signed(r.drawdown)}</td><td>${spark(r.series, 100)}</td>`}
        <td><button class="icon" data-detail="${s}" title="查看 ${s} 均线" aria-label="查看 ${s} 均线">${icon('arrow', 17)}</button></td></tr>`
    }).join('')}</tbody></table>${!list.length ? '<div class="empty">没有匹配的币种</div>' : ''}`
}
const phase = t => tag(t.phase, t.phase === '密集' ? 'blue' : t.phase === '发散' ? 'gold' : '')
const biasTag = b => tag(b, b === '多头共振' ? 'positive' : b === '空头共振' ? 'negative' : '')

function maPage() {
  const r = rows.find(r => r.symbol === state.symbol) || rows[0]
  const frame = data.markets[r.symbol][state.frame]
  // 先预热长均线，再截取六条线都有数值的区间。旧版离线快照只有末尾 120 根 OHLC。
  const n = Math.min(frame.bars.length, frame.closes.length - prefs.periods[2] + 1)
  chart = { key: r.symbol + state.frame, end: frame.end, interval: state.frame === 'h' ? hour : 4 * hour, bars: frame.bars.slice(-n),
    lines: r[state.frame].lines.map((l,i) => ({ name:l.name, values:l.values.slice(-n), color:lineColors[i], dash: !!(i % 2) })) }
  return `<div class="page-head"><h1>双均线系统${info('ma')}</h1>
    <button class="btn" data-open="settings">${icon('sliders', 16)}均线参数</button></div>
    <div class="grid-layout">
      <section class="panel chart-panel ${state.full ? 'full' : ''}">
        <div class="panel-head">
          <div class="actions"><button class="choose" data-open="coin">${asset(r.symbol, 27)}<span class="muted">/ USDT</span>${icon('down',15)}</button>
          <strong class="ma-price">${price(r.last)}</strong><span class="ma-day">${delta(r.day)} <small>24H</small></span></div>
          <div class="actions">${tabs('frame',[['h','1H'],['f','4H']],state.frame,'segment')}${expand()}</div>
        </div>
        <div class="legend ma-legend">${chart.lines.map(l => `<button data-focus="${l.name}" aria-pressed="false"><i style="color:${l.color};border-top-style:${l.dash ? 'dashed' : 'solid'}"></i>${l.name} <span style="color:${l.color}">${price(l.values.at(-1))}</span></button>`).join('')}</div>
        <div class="plot candles" id="plot" tabindex="0" aria-label="已收盘 K 线与六条均线，可拖动或用左右键平移，滚轮或加减键缩放"></div>
        <div class="candle-tools"><small id="window-label"></small>
          <button data-pan="older" aria-label="查看更早">‹</button><button data-pan="newer" aria-label="查看更晚">›</button>
          <button data-pan="out" aria-label="缩小 K 线">−</button><button data-pan="in" aria-label="放大 K 线">+</button>
          <button data-pan="reset" title="双击图表也可复位">回到最新</button>
        </div>
      </section>
      <section class="panel analysis"><div class="panel-head"><h2>最新双周期判断${info('ma')}</h2>${biasTag(r.bias)}</div>
        ${[r.h, r.f].map((t,i) => `<div class="analysis-block">
          <h3>${i ? '4H' : '1H'} <small>${stamp(data.markets[r.symbol][i ? 'f' : 'h'].end).slice(5)} 收盘</small>${phase(t)}</h3>
          <div><span>收盘位置</span><strong>${price(t.close)} · ${t.position === '线间' ? '六线之间' : '六线' + t.position}</strong></div>
          <div><span>均线带宽</span><strong>${fmt(t.spread)}%　${t.spread > t.previous ? '扩大' : t.spread < t.previous ? '缩小' : '持平'}</strong></div>
          <div><span>均线排列</span><strong>${t.trend} · MA${prefs.periods[0]} ${t.slope}</strong></div>
        </div>`).join('')}
      </section>
    </div>${marketTable(true)}`
}

/** 新闻按需取本地缓存。切页后保留结果，不能让慢响应覆盖其他页面。 */
async function readNews() {
  if (loadingNews) return
  loadingNews = true
  try {
    const [module, res] = await Promise.all([import('./bulletin.mjs'),fetch('/api/news',{signal:AbortSignal.timeout(10000)})])
    if (!res.ok) throw Error('新闻缓存不可用 ' + res.status)
    drawNews = module.bulletin
    feed = await res.json()
    if (page() === 'news') $('#page').innerHTML = drawNews(feed,state)
  } catch (error) {
    console.error(error)
    if (page() === 'news') {
      $('#page').innerHTML = feed ? drawNews({ ...feed, updated:0 },state) : '<div class="empty">暂未连上新闻服务，请点击刷新重试。</div>'
    }
  } finally { loadingNews = false }
}

/** 离线复盘仅在打开时读取一次。报告加载失败不影响现有模拟账户，切走后不覆盖新页面。 */
async function readSwing() {
  if (loadingSwing) return
  loadingSwing = true
  swingError = false
  try {
    const [module,res] = await Promise.all([import('./swing-view.mjs'),fetch('/swing-report.json',{signal:AbortSignal.timeout(10000)})])
    if (!res.ok) throw Error('复盘报告读取失败 '+res.status)
    const report = await res.json()
    if (!report.list?.length || !report.bars?.BTC) throw Error('缺少双均线报告数据')
    drawSwing = module.swingView
    swingReport = report
  } catch (error) {
    console.error(error)
    swingError = true
  } finally {
    loadingSwing = false
    if (page()==='paper' && state.view==='swing') render()
  }
}

/** 现货研究单独加载，不让行情轮询重复下载历史曲线。失败时仍可查看原模拟账户。 */
async function readSpot() {
  if (loadingSpot) return
  loadingSpot = true
  spotError = false
  try {
    const [module,res] = await Promise.all([import('./spot-view.mjs'),fetch('/spot-report.json',{signal:AbortSignal.timeout(10000)})])
    if (!res.ok) throw Error('现货报告读取失败 '+res.status)
    const report = await res.json()
    if (!report.list?.length || !report.extra || !report.list[0].test) throw Error('缺少现货评测数据')
    drawSpot = module.spotView
    spotReport = report
  } catch (error) {
    console.error(error)
    spotError = true
  } finally {
    loadingSpot = false
    if (page()==='paper' && state.view==='spot') render()
  }
}

function render() {
  header()
  // 新闻有独立的请求与缓存，行情不可用时也应能打开。
  if (page() === 'news') {
    chart = null
    $('#page').innerHTML = feed ? drawNews(feed,state) : '<div class="loading">正在读取中文快讯…</div>'
    if (!feed || Date.now() - feed.updated >= 180000) readNews()
    return
  }
  if (!data) return
  rows = calculate()
  const scroll = $('#table')?.scrollLeft || 0
  const input = $('#search')
  const focused = input && document.activeElement === input
  const cursor = input?.selectionStart
  if (page() === 'scan') {
    chart = null
    // 只在进入选币页时加载，切走后不能让旧请求覆盖新页面。
    import('./scanner.mjs').then(({ scanner }) => {
      if (page() === 'scan') $('#page').innerHTML = scanner(data, state)
    }).catch(error => {
      console.error(error)
      if (page() === 'scan') $('#page').innerHTML = '<div class="empty">技术指标暂未就绪，请在本地服务更新后刷新。</div>'
    })
  } else if (page() === 'paper') {
    const expanded = $('#page details')?.open
    let study
    if (state.view==='spot') {
      if (!spotReport && !spotError) readSpot()
      study = spotReport ? drawSpot(spotReport,state,data.spotWatch,data.trio) : {chart:null,html:spotError
        ? '<section class="panel pad">现货报告不可用 <button class="btn" data-retry-spot>重新加载</button></section>'
        : '<div class="loading">正在读取纯现货研究…</div>'}
    } else if (state.view==='swing') {
      if (!swingReport && !swingError) readSwing()
      study = swingReport ? drawSwing(swingReport,state,lineColors) : {chart:null,html:swingError
        ? '<section class="panel pad">复盘报告不可用 <button class="btn" data-retry-swing>重新加载</button></section>'
        : '<div class="loading">正在加载日周线回测…</div>'}
    }
    const sim = simulation(data, state.view, state.allocation,study)
    chart = sim.chart
    $('#page').innerHTML = sim.html
    if (expanded && $('#page details')) $('#page details').open = true
  } else {
    $('#page').innerHTML = page() === 'market' ? marketPage() : maPage()
  }
  if ($('#table')) $('#table').scrollLeft = scroll
  if (focused && $('#search')) {
    $('#search').focus({ preventScroll: true })
    $('#search').setSelectionRange(cursor, cursor)
  }
  document.body.classList.toggle('expanded', state.full)
  plot(chart)
}

function show(title, content) {
  const modal = $('#modal')
  modal.innerHTML = `<div class="panel-head"><h2 id="modal-title">${title}</h2><button class="icon" aria-label="关闭" data-close>${icon('close', 20)}</button></div><div class="dialog-body">${content}</div>`
  modal.showModal()
}

function explain(key) {
  const ref = state.base
  const count = rows?.find(r => r.symbol === ref)?.downCount ?? 0
  const helps = {
    news: ['新闻与事件来源', `<p>链捕手、PANews、方程式新闻提供中文 RSS，Gate 提供平台公告。服务端约每 3 分钟采集，失败时保留最近可用记录。点击来源可以核对原文。</p>
      <p>重要性按事件类型、规模、时效及同题来源评分。传闻、推广和未落地计划会降级。多家转述可能出自同一消息。阅读分数不直接触发交易。</p>
      <p>影响标签为关键词判断。解锁不等于卖出，资金流入也不保证上涨。关联币种来自标题和导语，宏观消息仅列出可能受影响的市场。</p>
      <p>未来日历合并新闻预告、人工核对的项目计划、第三方解锁估算及官方宏观日程。静态日程核对于 2026-12-26，临时改期请以原始来源为准。日历不会把未证实传闻当成已发生事件。</p>`],
    scan: ['选币依据', `<p>使用已收盘的 1H 和 4H 数据。每个周期有四票，每票只取 +1、0 或 −1。至少两票净支持为偏多，至少两票净反对为偏空，其他为中性。</p>
      <p>收盘价 > EMA20 > EMA60 记多，反向记空。MACD 看柱值正负。RSI 高于 55 或低于 45 分别记多或空。ADX 至少 20 时按 +DI 和 −DI 的大小投票。</p>
      <p>候选需两个周期同向、4H ADX 至少 20、两周期 RSI 均在 30 至 70 之间且 ATR 占比均低于 5%。过去 24 根小时线无零成交，行情新鲜时才显示。相同分数优先显示 4H ADX 较高者，最多三项。</p>
      <p>这些是本地筛选规则，不能预测收益。固定使用经典参数，不跟随双均线页调整。偏空仅作风险观察。</p>
      <a href="https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/rsi" target="_blank" rel="noopener noreferrer">RSI 指标说明 ↗</a>`],
    relative: ['如何比较强弱', `<p>每条线从区间起点的 0% 开始，展示到每个收盘时刻的累计涨跌幅。点击图例可单独高亮。基准切换会改变超额表现及抗跌值。</p>
      <p>超额表现为币种涨幅减去 ${ref} 涨幅，单位为百分点（pp）。最大回撤为从区间内任一收盘高点到随后低点的最大跌幅。</p>
      <p>最新价独立更新。30D 按小时收盘，其他区间按 15 分钟收盘。美股代币为独立的 xStocks 现货市场。感叹号表示区间内存在零成交 K 线。</p>`],
    rank: ['强势与抗跌', `<p>强势榜按区间涨跌幅降序排列，同一基准下也就是超额表现的顺序。只显示当前板块前 8 名。</p>
      <p>抗跌榜只看 ${ref} 下跌的 ${count} 个时段，把各币和基准在这些时段的收益分别复合，再相减。正值表示相对抗跌，单位为百分点（pp）。</p>
      <p>无下跌样本或下跌时段存在零成交时不排名。抗跌值为正，仍可能出现区间亏损。</p>`],
    ma: ['双均线判断', `<p>对每个周期分别计算 MA 和 EMA 各 ${prefs.periods.join('、')} 根。收盘高于或低于六条线，分别记为上方和下方，其余为线间。实线是 MA，虚线是 EMA。</p>
      <p>带宽 = 六线极差 ÷ 收盘价。≤ ${prefs.dense}% 为密集，≥ ${prefs.wide}% 且较前一根扩大为发散，其余为过渡。阈值为看板自定，可调整。</p>
      <p>两组均线都按短、中、长由高到低排列为多头，反向为空头。两个周期均为多头且价格都在上方才显示多头共振，空头共振反之。其余为观察。</p>
      <a href="https://www.youtube.com/watch?v=uts3EU0qj5Y" target="_blank" rel="noopener noreferrer">幣哥双均线指标公开教学 ↗</a>`],
    rules: ['模拟盘与筛选规则', `<p>现货筛选只允许用自有现金买入现货。按前四年排名，后两年复核，不改运行中的策略。多空存档保留旧的永续历史回测，未接入任何账户。</p>
      <p>运行中的模拟盘仅交易 BTC、ETH、SOL、BNB 四个现货交易对。每个模拟方案用同样的 100 万 USDT 等分给三套策略，成绩分别计算。</p>
      <p>复选组合使用六线双强、唐奇安保护版和每日双强。每日双强在 14 日上涨、收盘高于 MA120 的币中取涨幅前二。六线双强额外要求价格高于六线，MA 和 EMA 两组各自多头排列。北京时间 08:00 评估排名，唐奇安每 4 小时评估。上轮组合为 20 日动量、14 日动量和每日双强。</p>
      <p>复选与上轮组合只在 BTC 站上 MA120 时开新仓。收盘浮盈曾达 2% 后，若收盘回到买价的 101% 或以下则退出。收盘跌至入场价的 95% 或以下触发止损，跳空会扩大损失。</p>
      <p>原盘按前 550 天收益率减去 1.5 倍最大回撤幅度选出三套，后 180 天只对原盘留出。复选和上轮均参考过这 180 天。开仓合计上限 30%，单币 7.5%（双强 15%，原周度轮动 30%）。每侧手续费 0.10%，另计 0.05% 滑点。</p>
      <p>初次模拟按当时最新价入账，此后使用已收盘信号，下一根开盘价模拟成交。服务停止后重启会按历史开盘补算。无真实委托，历史盈利不代表未来表现。</p>
      ${(data?.report.rows || []).map(r => `<h3>${r.name}</h3><p>${escape(r.rule)}${escape(r.risk)}</p>`).join('')}
      <a target="_blank" href="/STRATEGIES.md" rel="noopener">公开教程、GitHub 示例及本地改编说明 ↗</a>`]
  }
  show(...helps[key])
}

function dialog(kind) {
  const menus = {
    base: ['对比基准', 'base', ['BTC', 'ETH', 'SOL']],
    more: ['更多板块', 'group', more],
    filter: ['均线形态', 'filter', ['全部形态','密集','发散','过渡','多头共振','空头共振','观察']],
    coin: ['切换币种', 'coin', rows.map(r => r.symbol)]
  }
  if (menus[kind]) {
    const [title, key, options] = menus[kind]
    const active = state[key === 'coin' ? 'symbol' : key]
    show(title, tabs(key, options.map(v => [v, byId[v] ? asset(v) : v]), active, 'options'))
  }
  if (kind === 'compare') {
    draft = [...prefs.selected]
    show('对比币种', `<p>最多同时比较 10 个币种。美股代币请切换到独立板块。</p>
      ${tabs('toggle', rows.filter(r => inMarket(r.symbol)).map(r => [r.symbol, asset(r.symbol, 21)]), '', 'options')}
      <div class="modal-actions"><button class="btn" data-reset>恢复默认</button><button class="btn primary" data-apply>应用</button></div>`)
    showDraft()
  }
  if (kind === 'settings') {
    show('均线参数', `<form id="params"><p>MA 和 EMA 共用周期，仅影响看板，不改变模拟策略。</p>
      <div class="fields">${prefs.periods.map((v,i) => `<label>${['短','中','长'][i]}周期<input required name="p" type="number" min="2" max="240" value="${v}"></label>`).join('')}</div>
      <div class="fields"><label>密集上限 (%)<input required name="dense" type="number" min="0.01" max="99" step="0.01" value="${prefs.dense}"></label>
      <label>发散下限 (%)<input required name="wide" type="number" min="0.02" max="100" step="0.01" value="${prefs.wide}"></label></div>
      <div class="modal-actions"><button class="btn" type="button" data-default>恢复默认</button><button class="btn primary">应用</button></div></form>`)
  }
}
function showDraft() {
  $('#modal [role=alert]')?.remove()
  document.querySelectorAll('[data-toggle]').forEach(b => {
    const on = draft.includes(b.dataset.toggle)
    b.classList.toggle('active', on)
    b.setAttribute('aria-pressed', on)
  })
  $('[data-apply]').textContent = `应用 (${draft.length}/10)`
}

function highlight(symbol) {
  document.querySelectorAll('[data-focus]').forEach(b => b.setAttribute('aria-pressed', b.dataset.focus === symbol))
  focusLine(symbol)
}
function selectCoin(symbol, detail) {
  if (detail || page() === 'ma') {
    state.symbol = symbol
    if (page() !== 'ma') location.hash = 'ma'
    else render()
  } else {
    if (!selectedRows().some(r => r.symbol === symbol)) {
      if (!inMarket(symbol)) {
        state.group = '美股代币'
      } else {
        prefs.selected = [symbol, ...selectedRows().map(r => r.symbol).filter(inMarket)].slice(0,10)
        state.group = '全部'
        save()
      }
      render()
    }
    highlight(symbol)
  }
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

// 页面内容会随行情替换，用事件委托保留交互，输入框和弹窗内容不随自动刷新被清空。
document.addEventListener('click', e => {
  const b = e.target.closest('button, [data-row]')
  if (!b || !data) return
  const d = b.dataset
  if (d.help) return explain(d.help)
  if ('retrySwing' in d) return readSwing()
  if ('retrySpot' in d) return readSpot()
  const spotKeys = ['spotId','spotGroup','spotOrder','spotCurve','spotRisk','turnSet','turnPick','mixPick']
  if (spotKeys.some(key=>d[key])) {
    for (const key of spotKeys) if (d[key]) state[key] = d[key]
    if (d.turnSet) state.turnPick = '0'
    render()
    if (d.turnPick) $('#turn-signal')?.scrollIntoView({behavior:'smooth',block:'start'})
    else if (d.spotId || d.mixPick) window.scrollTo({top:0,behavior:'smooth'})
    return
  }
  if (d.scenario || d.historyChart || d.contract || d.trade) {
    if (d.scenario) Object.assign(state,{scenario:d.scenario,trade:null})
    if (d.contract) Object.assign(state,{contract:d.contract,trade:null})
    if (d.historyChart) state.historyChart = d.historyChart
    // 切换日周线只改变展示，原来的合约和逐笔标记一起保留。
    if (d.trade) {
      const selected = swingReport.list.find(x=>x.id===state.scenario).trades[Number(d.trade)]
      Object.assign(state,{trade:Number(d.trade),contract:selected.s,historyChart:state.scenario==='weekly'?'weekly':'daily'})
    }
    render()
    if (d.trade) $('#swing-chart')?.scrollIntoView({block:'center',behavior:'smooth'})
    if (d.scenario) window.scrollTo({top:0,behavior:'smooth'})
    return
  }
  if (d.newsMode || d.topic || 'load' in d) {
    if (d.newsMode) Object.assign(state,{newsMode:d.newsMode,topic:'全部',limit:20})
    if (d.topic) Object.assign(state,{topic:d.topic,limit:20})
    if ('load' in d) state.limit += 20
    render()
    return
  }
  if (d.check || d.pool || d.tf) {
    if (d.pool) { state.pool = d.pool; state.check = '' }
    if (d.check) state.check = d.check
    if (d.tf) state.tf = d.tf
    render()
    if (d.check) window.scrollTo({ top:0, behavior:'smooth' })
    return
  }
  if (d.detail && page() === 'scan') {
    state.frame = state.tf
    state.group = inMarket(d.detail) ? '全部' : '美股代币'
    state.filter = '全部形态'
  }
  if (d.open) return dialog(d.open)
  if ('close' in d) return $('#modal').close()
  if ('focus' in d) return highlight(b.getAttribute('aria-pressed') === 'true' ? null : d.focus)
  if (d.pick || d.detail || d.row) return selectCoin(d.pick || d.detail || d.row, !!(d.detail || d.row))
  if (d.toggle || 'reset' in d) {
    if ('reset' in d) draft = [...defaultLines]
    else if (draft.includes(d.toggle)) draft = draft.filter(s => s !== d.toggle)
    else if (draft.length < 10) draft.push(d.toggle)
    else return toast('最多选 10 个币种，请先取消一个')
    return showDraft()
  }
  if ('apply' in d) {
    if (!draft.length) return toast('至少选择一个币种')
    prefs.selected = draft
    state.group = '全部'
    save()
  } else if ('default' in d) {
    Object.assign(prefs, { periods:[20,60,120], dense:1, wide:3 })
    save()
  } else if ('full' in d) state.full = !state.full
  else if (d.sort) {
    state.order = state.sort === d.sort ? -state.order : -1
    state.sort = d.sort
  } else if (d.star) {
    prefs.stars = prefs.stars.includes(d.star) ? prefs.stars.filter(s => s !== d.star) : [...prefs.stars, d.star]
    save()
  } else if (d.coin) {
    state.symbol = d.coin
    state.group = inMarket(d.coin) ? '全部' : '美股代币'
  } else if (d.group) {
    state.group = d.group
    state.query = ''
    if (page() === 'ma' && groupRows().length) state.symbol = groupRows()[0].symbol
  } else {
    const key = ['range','rank','base','frame','filter','view','allocation'].find(key => key in d)
    if (!key) return
    state[key] = d[key]
  }
  $('#modal').close()
  render()
})

$('#modal').addEventListener('submit', e => {
  e.preventDefault()
  const fields = new FormData(e.target)
  const periods = fields.getAll('p').map(Number)
  const dense = +fields.get('dense')
  const wide = +fields.get('wide')
  if (periods[0] >= periods[1] || periods[1] >= periods[2] || dense >= wide) {
    return toast('周期需依次增大，密集上限需低于发散下限')
  }
  Object.assign(prefs, { periods, dense, wide })
  save()
  $('#modal').close()
  render()
})
document.addEventListener('input', e => {
  if (e.target.id !== 'search') return
  state.query = e.target.value
  $('#table').innerHTML = tableBody(page() === 'ma')
})
document.addEventListener('keydown', e => {
  if ($('#modal').open) return
  if (e.key === 'Escape' && state.full) {
    state.full = false
    render()
  }
  if (e.key === '/' && $('#search') && !e.target.matches('input') && !state.full) {
    e.preventDefault()
    $('#search').focus()
  }
})
window.addEventListener('hashchange', () => {
  Object.assign(state, { query:'', full:false, sort:page() === 'ma' ? 'symbol' : 'change', order:page() === 'ma' ? 1 : -1 })
  $('#modal').close()
  render()
  window.scrollTo(0, 0)
})

/** 服务独立刷新，浏览器轮询只读快照。连接断开时保留最后一次数据并标记离线。 */
async function refresh(manual = false) {
  if (busy) return
  if (page() === 'news') {
    if (manual || !feed || Date.now() - feed.updated >= 180000) await readNews()
    if (manual) return
  }
  busy = true
  $('#refresh').classList.add('spin')
  try {
    const res = await fetch(manual ? '/api/refresh' : '/api/status', { signal: AbortSignal.timeout(20000) })
    if (!res.ok) throw Error('行情请求失败 ' + res.status)
    const next = await res.json()
    // 两个现货盘的同步时间相互独立，不能只跟随主行情刷新。
    const trioChanged = data?.trio?.at!==next.trio?.at || data?.trio?.paused!==next.trio?.paused
    const watchChanged = data?.spotWatch?.end!==next.spotWatch?.end || data?.spotWatch?.paused!==next.spotWatch?.paused
    if (trioChanged || watchChanged || !data || data.at !== next.at || data.offline !== next.offline || data.paused !== next.paused || data.paper?.last !== next.paper?.last ||
        data.trialPaused !== next.trialPaused || data.forwardPaused !== next.forwardPaused ||
        !!data.report.research !== !!next.report.research) {
      data = next
      // 历史数据固定，现货轮询不能打断复盘中的拖动和表格滚动。
      if (page()==='paper' && state.view==='swing' && swingReport && $('#swing-chart')) header()
      else if (page()==='paper' && state.view==='spot' && spotReport && $('#spot-study') &&
          !(watchChanged && state.spotId==='watch') && !(trioChanged && state.spotId==='trio')) header()
      else if (page()==='news') header()
      else render()
    } else header()
    if (manual) toast(data.offline ? '未获取到新行情' : '行情已同步')
  } catch (error) {
    console.error(error)
    if (data) {
      data.offline = true
      data.paused = true
      header()
    } else if (page() !== 'news') $('#page').innerHTML = '<div class="empty">无法连接本地服务，请检查服务后点击刷新。</div>'
  } finally {
    busy = false
    $('#refresh').classList.remove('spin')
  }
}
$('#refresh').innerHTML = icon('refresh', 17)
$('#refresh').onclick = () => refresh(true)
$('#theme').onclick = () => {
  prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark'
  save()
  theme()
}
theme()
header()
refresh()
setInterval(() => { if (!document.hidden) refresh() }, 20000)
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh() })

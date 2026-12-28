import { $, price, signed, fmt, dot, stamp, date, time } from './ui.mjs'
import { hour } from './assets.mjs'

const ns = 'http://www.w3.org/2000/svg'
let observer
let active
const windows = new Map()

/** 取距最新 offset 根、宽 count 根的视窗，同步裁剪 K 线、时间及所有均线，不改变原数组。 */
export function candleView(options, count, offset) {
  const size = options.bars.length
  count = Math.min(size, Math.max(12, Math.round(count)))
  offset = Math.min(size - count, Math.max(0, Math.round(offset)))
  const cut = values => values.slice(size - count - offset, size - offset)
  return { ...options, count, offset, end: options.end - offset * options.interval,
    bars: cut(options.bars), lines: options.lines.map(l => ({ ...l, values: cut(l.values) })) }
}

/**
 * 绑定单个币种与周期的视窗，返回重绘函数。拖动时捕获指针，避免滑出图后卡在拖动状态。
 * 停在历史时按时间保持位置，停在末端时跟随下一次收盘。
 */
function explorer(box, source) {
  const prev = source.trade ? null : windows.get(source.key)
  const shift = prev ? (prev.offset ? (source.end - prev.end) / source.interval : 0) : source.initialOffset??0
  let view = candleView(source, prev?.count ?? source.initialCount ?? 96, shift)
  const pointers = new Map()
  let anchor
  const clamp = n => Math.max(0, Math.min(1, n))
  const width = () => Math.max(1, box.clientWidth - (box.clientWidth < 570 ? 58 : 77) - 14)
  const fraction = px => clamp(1 - (box.getBoundingClientRect().right - 14 - px) / width())
  function redraw() {
    draw(box, view)
    const { count, offset, end } = view
    windows.set(source.key, { count, offset, end })
    $('#window-label').textContent = (box.clientWidth > 480 ? '拖动平移 · 滚轮缩放　' : '') +
      count + ' 根 · ' + (offset ? '历史' : '最新')
    document.querySelectorAll('.ma-legend button span').forEach((label, i) => {
      label.textContent = price(view.lines[i].values.at(-1))
    })
    const size = source.bars.length
    const disabled = { older: offset + count === size, newer: offset === 0, in: count <= 12, out: count === size }
    for (const b of document.querySelectorAll('[data-pan]')) b.disabled = !!disabled[b.dataset.pan]
  }
  function move(n, offset) {
    const next = candleView(source, n, offset)
    if (next.count === view.count && next.offset === view.offset) return
    view = next
    redraw()
  }
  // 指针所在 K 线作为缩放中心，手指中点移动时也能同时平移。
  function zoom(base, multiple, target, origin = target) {
    const n = Math.max(12, Math.min(source.bars.length, Math.round(base.count * multiple)))
    move(n, base.offset + (base.count - 1) * (1 - origin) - (n - 1) * (1 - target))
  }
  function act(key) {
    if (key === 'reset') move(96, 0)
    else if (key === 'older' || key === 'newer') move(view.count, view.offset + view.count * (key === 'older' ? 0.25 : -0.25))
    else zoom(view, key === 'in' ? 0.75 : 1.33, view.offset ? 0.5 : 1)
  }
  for (const b of document.querySelectorAll('[data-pan]')) b.onclick = () => act(b.dataset.pan)
  box.ondblclick = () => act('reset')
  box.onkeydown = e => {
    const key = { ArrowLeft:'older', ArrowRight:'newer', '+':'in', '=':'in', '-':'out', End:'reset' }[e.key]
    if (key) { e.preventDefault(); act(key) }
  }
  box.addEventListener('wheel', e => {
    e.preventDefault()
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) move(view.count, view.offset - e.deltaX * view.count / width())
    else zoom(view, Math.exp(Math.max(-0.35, Math.min(0.35, e.deltaY * (e.deltaMode ? 0.07 : 0.0025)))), fraction(e.clientX))
  }, { passive: false })
  function gesture() {
    const [x, y = x] = pointers.values()
    return { view, x: (x + y) / 2, span: Math.max(1, Math.abs(x - y)) }
  }
  box.onpointerdown = e => {
    if (e.button !== 0 || pointers.size >= 2) return
    box.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, e.clientX)
    anchor = gesture()
  }
  box.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return
    e.stopImmediatePropagation()
    pointers.set(e.pointerId, e.clientX)
    const g = gesture()
    if (pointers.size === 2) zoom(anchor.view, anchor.span / g.span, fraction(g.x), fraction(anchor.x))
    else move(anchor.view.count, anchor.view.offset + (g.x - anchor.x) * (anchor.view.count - 1) / width())
  }, true)
  box.onlostpointercapture = e => {
    pointers.delete(e.pointerId)
    if (pointers.size) anchor = gesture()
  }
  return redraw
}

/** 在容器尺寸改变时重新排坐标和右侧标签，切页时停止观察旧容器。 */
export function plot(options) {
  observer?.disconnect()
  const box = $('#plot')
  active = null
  if (!box || !options?.lines.length) return
  const redraw = options.bars ? explorer(box, options) : () => draw(box, options)
  observer = new ResizeObserver(redraw)
  observer.observe(box)
}

export function focusLine(symbol) {
  if (!active) return
  const exists = active.some(e => e.dataset.key === symbol)
  for (const e of active) e.style.opacity = !exists || e.dataset.key === symbol ? 1 : 0.16
}

// 优先保留末值的真实高度，冲突时先向下摊开，再从底部回推。连接线仍指向真实末值。
function arrange(lines, top, bottom) {
  const gap = Math.min(27, (bottom - top) / Math.max(lines.length - 1, 1))
  let next = top
  for (const line of lines) {
    line.label = Math.max(next, line.y)
    next = line.label + gap
  }
  next = bottom
  for (const line of lines.slice().reverse()) {
    line.label = Math.min(next, line.label)
    next = line.label - gap
  }
  return gap
}

/** 用原始等距收盘序列绘制比较图或 MA 图。bars 为可选同长度 OHLC 数据。 */
function draw(box, { lines, end, interval, bars, tags = false, utc = false, trade }) {
  const w = box.clientWidth
  const h = box.clientHeight
  if (w < 100 || h < 80) return
  const count = lines[0].values.length
  const start = end - interval * (count - 1)
  const compact = w < 570
  const withTags = tags && w > 460
  const left = bars ? (compact ? 58 : 77) : compact ? 37 : 53
  const right = w - (withTags ? 134 : 14)
  const top = 14
  const bottom = h - 34
  const vals = lines.flatMap(line => line.values)
  if (bars) vals.push(...bars.flat())
  // 逐笔复盘只在持仓所在区间叠加保护位，平移到其他日期后恢复按当时行情定标。
  const showTrade = trade && trade.from<end+interval && trade.to>start
  if (showTrade) vals.push(trade.stop,trade.target,trade.exit)
  const low = Math.min(...vals)
  const high = Math.max(...vals)
  const raw = (high - low || Math.abs(high) * 0.02 || 1) / (h > 420 ? 7 : 5.5)
  const unit = 10 ** Math.floor(Math.log10(raw))
  const step = unit * [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(n => n * unit >= raw)
  const lo = Math.floor(low / step - 0.05)
  const hi = Math.ceil(high / step + 0.05)
  const x = i => left + (right - left) * i / (count - 1)
  const y = v => top + (bottom - top) * ((hi - v / step) / (hi - lo))
  const decimals = Math.max(0, Math.min(8, Math.ceil(-Math.log10(step)) + (Number.isInteger(step * 10 ** Math.ceil(-Math.log10(step))) ? 0 : 1)))
  const level = n => bars ? fmt(n, decimals) : +n.toFixed(decimals) + '%'
  const parts = []
  const tick = (px, py, txt, align) => `<text x="${px}" y="${py}" text-anchor="${align}">${txt}</text>`
  for (let j = lo; j <= hi; j++) {
    const py = y(j * step)
    parts.push(`<path class="${j === 0 ? 'zero' : 'grid'}" d="M${left} ${py}H${right}"/>`,
      tick(left - 10, py + 4, level(j * step), 'end'))
  }
  const days = (end - start) / (24 * hour)
  const ticks = Math.min(9, Math.max(2, Math.floor((right - left) / (days > 1 && days < 5 ? 132 : 90))))
  for (let i = 0; i <= ticks; i++) {
    const index = Math.round(i / ticks * (count - 1))
    const px = x(index)
    const t = start + interval * index
    const label = utc ? new Date(t).toISOString().slice(days>365?0:5,days>365?7:10)
      : days <= 1 ? time(t).slice(0, 5) : days < 5 ? date(t).slice(5).replace('-', '/') + ' ' + time(t).slice(0, 5) : date(t).slice(5).replace('-', '/')
    parts.push(`<path class="grid vertical" d="M${px} ${top}V${bottom}"/>`,
      tick(px, h - 8, label, i === 0 ? 'start' : i === ticks ? 'end' : 'middle'))
  }

  if (bars) {
    const thick = Math.max(0.6, (right - left) / count * 0.65)
    bars.forEach(([o, high, low, c], i) => {
      parts.push(`<g class="${c >= o ? 'up' : 'down'}"><path d="M${x(i)} ${y(high)}V${y(low)}" stroke="currentColor"/><rect fill="currentColor" x="${x(i) - thick / 2}" y="${Math.min(y(o), y(c))}" width="${thick}" height="${Math.max(1, Math.abs(y(o) - y(c)))}"/></g>`)
    })
  }

  const sorted = lines.map(l => ({ ...l, y: y(l.values.at(-1)) })).sort((a, b) => a.y - b.y)
  const gap = arrange(sorted, top, bottom)
  for (const { name, values, color, y: py, label, dash } of sorted) {
    const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(2)}`).join('')
    const path = `<path d="${d}" stroke="${color}" stroke-width="${bars ? 1.5 : 1.7}" stroke-dasharray="${dash ? '5 3' : 'none'}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
    let tag = ''
    if (withTags) {
      const height = Math.min(gap - 2, 22)
      tag = `<path d="M${right},${py} L${right + 14},${label}h6" fill="none" stroke="${color}" opacity=".62"/>
        <rect x="${right + 20}" y="${label - height / 2}" width="112" height="${height}" rx="4" fill="${color}" opacity=".135"/>
        <g class="end" style="color:${color}">${tick(right + 27, label + 4, name, 'start')}${tick(w - 9, label + 4, signed(values.at(-1)), 'end')}</g>`
    }
    parts.push(`<g class="series" data-key="${name}">${path}${!bars ? `<circle cx="${right}" cy="${py}" r="3.1" fill="${color}" stroke="var(--panel)" stroke-width="1"/>` : ''}${tag}</g>`)
  }
  if (showTrade) {
    const a = Math.floor((trade.from-start)/interval)
    const b = Math.floor((trade.to-1-start)/interval)
    const x1 = x(Math.max(0,a)), x2 = x(Math.min(count-1,b))
    for (const [value,color] of [[trade.stop,'var(--down)'],[trade.target,'var(--up)'],[trade.entry,'var(--sub)']]) {
      parts.push(`<path d="M${x1} ${y(value)}H${x2}" stroke="${color}" stroke-width="1.8" stroke-dasharray="6 3"/>`)
    }
    for (const [index,value,color] of [[a,trade.entry,'var(--accent)'],[b,trade.exit,trade.pnl>0?'var(--up)':'var(--down)']]) {
      if (index>=0 && index<count) parts.push(`<circle cx="${x(index)}" cy="${y(value)}" r="5" stroke="var(--panel)" stroke-width="2" fill="${color}"/>`)
    }
  }
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('width', w)
  svg.setAttribute('height', h)
  svg.innerHTML = parts.join('') + `<g class="cross" visibility="hidden"><path d="M0 ${top}V${bottom}" stroke="var(--sub)" stroke-dasharray="4 3"/>
    ${lines.map(l => `<circle r="3.5" fill="${l.color}" stroke="var(--panel)"/>`).join('')}</g>`
  const tooltip = document.createElement('div')
  tooltip.className = 'tooltip'
  tooltip.hidden = true
  box.replaceChildren(svg, tooltip)
  active = [...svg.querySelectorAll('.series')]
  // 点击榜单可能刚刚换掉整张图。重排坐标或结束悬停时仍保留图例的选中状态。
  const restore = () => focusLine($('[data-focus][aria-pressed=true]')?.dataset.focus)
  restore()
  const cross = svg.querySelector('.cross')
  const hide = () => {
    cross.setAttribute('visibility', 'hidden')
    tooltip.hidden = true
    restore()
  }
  // 所有线共用一个时间点，十字线和浮窗都从同一根数据取值。
  box.onpointermove = e => {
    const rect = box.getBoundingClientRect()
    const px = e.clientX - rect.left
    if (px > right + 4 || px < left - 4) {
      hide()
      const key = e.target.closest('[data-key]')?.dataset.key
      if (px > right && withTags && key) focusLine(key)
      return
    }
    const i = Math.min(count - 1, Math.max(0, Math.round((px - left) / (right - left) * (count - 1))))
    cross.setAttribute('visibility', 'visible')
    cross.setAttribute('transform', `translate(${x(i)},0)`)
    restore()
    const values = lines.map((l, j) => {
      cross.children[j + 1].setAttribute('cy', y(l.values[i]))
      return { ...l, val: l.values[i] }
    })
    if (!bars) values.sort((a, b) => b.val - a.val)
    tooltip.innerHTML = `<small>${utc ? new Date(start+i*interval).toISOString().slice(0,10)+' UTC' : stamp(start + i * interval)}</small>` +
      (bars ? `<div>开 / 收 <b>${price(bars[i][0])} / ${price(bars[i][3])}</b></div><div>高 / 低 <b>${price(bars[i][1])} / ${price(bars[i][2])}</b></div>` : '') +
      values.map(l => `<div>${dot(l.color)}${l.name}<b>${bars ? price(l.val) : signed(l.val)}</b></div>`).join('')
    tooltip.hidden = false
    tooltip.style.left = Math.max(0, x(i) > w * 0.55 ? x(i) - tooltip.offsetWidth - 16 : Math.min(w - tooltip.offsetWidth, x(i) + 16)) + 'px'
    tooltip.style.top = Math.max(2, Math.min(h - tooltip.offsetHeight - 5, e.clientY - rect.top - 55)) + 'px'
  }
  box.onpointerleave = hide
  box.onpointercancel = hide
}

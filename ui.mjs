const paths = {
  news: 'M4 4h13v15a2 2 0 0 0 4 0V8h-4M19 21H5a2 2 0 0 1-2-2V4h1m3 4h6m-6 4h6m-6 4h4',
  scan: 'M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 9-9m-3 0h3v3',
  market: 'M3 3v17h18M6 15l4-5 4 3 7-8M16 5h5v5',
  ma: 'M6 3v4m0 10v4M3.5 7h5v10h-5zM17 2v3m0 9v6M14.5 5h5v9h-5z',
  paper: 'M20 8H6a3 3 0 0 1 0-6h12v6M3 5v14a2 2 0 0 0 2 2h15V8m0 4h-4a2.5 2.5 0 1 0 0 5h4',
  refresh: 'M3 10a9 9 0 0 1 15-5l3 3m0-6v6h-6M21 14a9 9 0 0 1-15 5l-3-3m0 6v-6h6',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  moon: 'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.2',
  down: 'M6 9l6 6 6-6', plus: 'M12 4v16M4 12h16', close: 'M6 6l12 12M18 6 6 18',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  shrink: 'M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6',
  search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0M16 16l5 5',
  star: 'm12 2 3 6.5 7 1-5 5 1.2 7L12 18l-6.2 3.5 1.2-7-5-5 7-1Z',
  check: 'm5 12 4.5 4.5L20 6',
  sort: 'm8 9 4-4 4 4M8 15l4 4 4-4',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  sliders: 'M3 7h4m5 0h9M3 17h10m5 0h3M7 4.5h5v5H7zm6 10h5v5h-5z',
  hot: 'M2 18l7-8 4 4 8-9m-7 0h7v7',
  shield: 'M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM9 12l2 2 4-5',
  book: 'M12 6C8 4 5 4 2 5v14q5-2 10 0 5-2 10 0V5q-5-1-10 1v13',
  layers: 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5'
}

export const icon = (key, size = 18) => `<svg class="glyph" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`
export const $ = s => document.querySelector(s)
export const fmt = (n, digits = 2) => n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
export const price = n => fmt(n, n >= 100 ? 2 : n >= 1 ? 3 : n >= 0.1 ? 4 : 6)
export const signed = (n, unit = '%') => n == null ? '—' : (n > 0 ? '+' : '') + fmt(n) + unit
export const tone = n => !n ? '' : n > 0 ? 'up' : 'down'
export const delta = (n, unit = '%') => `<span class="numeric ${tone(n)}">${signed(n, unit)}</span>`
export const escape = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export const info = help => `<button class="icon info" data-help="${help}" aria-label="查看说明">${icon('info', 16)}</button>`
export const dot = color => `<i class="dot" style="background:${color}"></i>`
export const date = t => new Date(t).toLocaleDateString('sv-SE')
export const time = t => new Date(t).toTimeString().slice(0, 8)
export const stamp = t => date(t) + ' ' + time(t).slice(0, 5)
export const tabs = (key, choices, active, cls = 'tabs') => `<div class="${cls}">${choices.map(([id, label]) => `<button data-${key}="${id}" aria-pressed="${id === active}" class="${id === active ? 'active' : ''}">${label}</button>`).join('')}</div>`

/** 折线只抽取等距样本以便小图保持清晰，计算和主图仍使用所有原始点。 */
export function spark(points, w = 90, h = 30) {
  const line = points.filter((v, i) => i % Math.max(1, Math.round(points.length / 56)) === 0 || i === points.length - 1)
  const min = Math.min(...line)
  const span = Math.max(...line) - min
  const d = line.map((v, i) => `${i ? 'L' : 'M'}${(1 + i / (line.length - 1) * (w - 2)).toFixed(1)} ${(span ? 3 + (h - 6) * (1 - (v - min) / span) : h / 2).toFixed(1)}`).join(' ')
  return `<svg class="spark ${tone(points.at(-1))}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path d="${d}" stroke="currentColor" fill="none" stroke-width="1.55" stroke-linejoin="round"/></svg>`
}

// 底色和图形都只取本地常量。图标在同一页会重复出现，不使用会相互冲突的 SVG id。
const icons = {
  BTC: ['#f7931a', `<g transform="rotate(14 16 16)">
    <path d="M13 5v4m4-4v4m-4 14v4m4-4v4" stroke="white" stroke-width="1.8"/>
    <path fill-rule="evenodd" d="M8.8 8h8.5c6.5 0 7.2 5.7 3.5 7.2 5.4 1.6 3.6 8.8-2.6 8.8H8.6l.5-2.4h1.3c.8 0 1-.3 1-1v-9c0-.9-.4-1.2-1.2-1.2H8.8zm6.2 2.5v4.1c5.4.4 5.7-4.5 0-4.1zm0 6.4v4.6c6.7.5 6.6-5 0-4.6z"/>
  </g>`],
  ETH: ['#617dee', `<path d="M16 3 8 16l8 4.7 8-4.7zM8 17.7 16 29l8-11.3-8 4.8z"/>
    <path fill="#bdceff" d="m16 3 8 13-8 4.7zm0 19.5 8-4.8L16 29z"/>
    <path fill="#7994ed" d="m8 16 8-3.6 8 3.6-8 4.7z"/>
    <path fill="#a7bdff" d="m8 16 8-3.6v8.3z"/>`],
  SOL: ['#080a0f', `<path fill="#28e1ad" d="M9.8 7.5H27l-4.8 4.6H5z"/>
    <path fill="#55a3ed" d="M5 13.7h17.2l4.8 4.6H9.8z"/>
    <path fill="#aa5bff" d="M9.8 19.9H27l-4.8 4.6H5z"/>`],
  ZEC: ['#f4b728', `<path fill="#141923" d="M14.4 5h3.2v3.5H23v3l-9.7 9H23v3h-5.4V27h-3.2v-3.5H9v-3l9.6-9H9v-3h5.4z"/>`],
  HYPE: ['#082928', `<path fill="#79fce0" d="M3.6 16c0-3.3 1.6-6.8 4.4-6.8 3.6 0 3.6 4.5 7 4.5 3.8 0 3.3-7.3 7.6-7.3 3.6 0 5.8 4.9 5.8 9.6s-2.2 9.6-5.8 9.6c-4.3 0-3.8-7.3-7.6-7.3-3.4 0-3.4 4.5-7 4.5-2.8 0-4.4-3.5-4.4-6.8z"/>`],
  LIT: ['#08090b', `<path d="M7 6h8.4v20H7zm10 9h8v11h-8z"/>`],
  XRP: ['#1a1c20', `<path d="M5 7h4.6l4.1 4a3.3 3.3 0 0 0 4.6 0l4.1-4H27l-6.5 6.2a6.6 6.6 0 0 1-9 0zM5 25h4.6l4.1-4a3.3 3.3 0 0 1 4.6 0l4.1 4H27l-6.5-6.2a6.6 6.6 0 0 0-9 0z"/>`],
  BNB: ['#f3ba2f', `<path d="M16 4 8.4 11.6l2.8 2.8L16 9.6l4.8 4.8 2.8-2.8zm0 24-7.6-7.6 2.8-2.8 4.8 4.8 4.8-4.8 2.8 2.8zM4 16l2.9-2.9L9.8 16l-2.9 2.9zm9.1 0 2.9-2.9 2.9 2.9-2.9 2.9zm9.1 0 2.9-2.9L28 16l-2.9 2.9z"/>`],
  SUI: ['#489ef5', `<path fill="none" stroke="white" stroke-width="2.1" stroke-linejoin="round" d="M16 4.8 9 15.5a8.2 8.2 0 1 0 14 0zM12.2 10.7c-1.4 6.1 9.9 5.3 8.6 14.1"/>`],
  PUMP: ['#19252c', `<g transform="rotate(42 16 16)">
    <rect x="10" y="4" width="12" height="24" rx="6"/>
    <path fill="#52d59b" d="M11 16h10v6a5 5 0 0 1-10 0z"/>
    <path stroke="#99efc4" stroke-width="1.6" stroke-linecap="round" d="M13 18v4"/>
  </g>`],
  LINK: ['#2a5ada', `<path fill="none" stroke="white" stroke-width="3.8" d="m16 6 8.7 5v10L16 26l-8.7-5V11z"/>`],
  UNI: ['#ff198b', `<path d="m4 4 10 7c5.8-2.4 10 1 12.9 5.9l-4.6-1.8c3.2 2.7 3.5 6.7 2.2 10.2-1-3.6-3.7-5.4-6.7-6.4l-6 4.4c-2.3 1.3-4.6-1-3.4-3.2l3.4-6.5zm10 5.9-.4-4.4 3.9 3.4z"/>
    <path fill="#ff198b" d="m13 15 3-1-2.1 2.7z"/>`],
  AAVE: ['#9288fa', `<path d="M4 19a12 12 0 0 1 24 0h-3.6a8.4 8.4 0 0 0-16.8 0z"/>
    <circle cx="12.8" cy="19" r="2.2"/><circle cx="19.2" cy="19" r="2.2"/>`],
  ONDO: ['#172f50', `<g fill="none" stroke="white" stroke-width="1.65" transform="rotate(-42 16 16)">
    <circle cx="16" cy="16" r="10.8"/><ellipse cx="16" cy="16" rx="10.8" ry="7"/><ellipse cx="16" cy="16" rx="10.8" ry="3.2"/>
  </g>`],
  ARB: ['#223551', `<path d="m6 18 5.7-10h4L7.3 22 6 21zm2.6 5 8.8-15h3.9L11.5 25z"/>
    <path fill="#299fe9" d="m16.7 19.3 2-3.5 4.3 7.6-2.9 1.7zm3-5.1 2-3.4L26 18v3.2l-1.6 1z"/>
    <path fill="none" stroke="#bbd5e7" stroke-width="1.8" stroke-linejoin="round" d="m16 4 10.4 6v12L16 28 5.6 22V10z"/>`],
  ALGO: ['#090b0c', `<path d="M4 25 15.5 6h3.6l1.8 6h4.6l-1.6 2.9h-2.1L25 25h-3.8L19 17l-4.8 8H10l7.6-12.6-.5-1.9L8.2 25z"/>`],
  MON: ['#7661fb', `<path fill-rule="evenodd" d="M5 13Q8 5 17 5c6 0 10 6 10 12q-1 9-11 10C9 27 3 20 5 13zm6-1c-1 4 3 9 7 10s5-3 3-7-9-8-10-3z"/>`],
  AERO: ['#225fff', `<path d="m4 23 10-16h3l11 16h-5L15.6 12 9 23zm8 0 4-6 4 6z"/>`],
  ZRO: ['#08090c', `<path d="M5 8h13l-2.5 3.6h-5L5 17zm9 4h4L9 24H4zm4.6-4H27v16H11l2.6-3.7H23v-8.6h-3.3v6h-3.8v-6z"/>`],
  MSTRX: ['#f47223', `<path d="M5 24V8h4l7 8 7-8h4v16h-4V14l-7 8-7-8v10z"/>`],
  NVDAX: ['#76b900', `<path fill="none" stroke="white" stroke-width="2" d="M4 16Q15 2 28 15 17 30 7 17q8-10 16-2-6 9-11 2 3-4 6-1"/>`],
  DOGE: ['#c9aa45', `<path fill-rule="evenodd" d="M10 6h6c12 0 12 20 0 20h-6V17H7v-2h3zm4 3.5V15h4v2h-4v5.5h2c7 0 7-13 0-13z"/>`],
  TAO: ['#111215', `<path d="M5 9h22l-2 3h-7v8c0 3 2 4 5 2l-1 3c-4 2-8 0-8-4v-9H5z"/>`],
  ENA: ['#090b0e', `<path d="M6 7h19v3H12l6 6-6 6h13v3H6v-2.5l7-6.5-7-6.5z"/>`],
}

/**
 * 按币种代码和像素尺寸返回内联 SVG。未知代码共用占位图，避免把外部文本写进标签。
 */
export function coinIcon(symbol, size = 24) {
  const key = typeof symbol === 'string' ? symbol.toUpperCase() : ''
  const [color, glyph] = Object.hasOwn(icons, key)
    ? icons[key]
    : ['#526074', '<circle cx="16" cy="16" r="5"/>']
  const pixels = Number.isFinite(size) && size > 0 ? size : 24
  return `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="${pixels}" height="${pixels}" viewBox="0 0 32 32" fill="white"><circle cx="16" cy="16" r="15.6" fill="${color}" stroke="white" stroke-opacity=".15" stroke-width=".8"/>${glyph}</svg>`
}

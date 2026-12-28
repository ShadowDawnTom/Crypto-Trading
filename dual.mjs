import { hour, universe } from './assets.mjs'
import { moving } from './indicators.mjs'

// 公开教学没有规定数值。沿用看板的 1% 密集阈值，连续 3 根确认，回踩机会只保留 20 根。
export const dualIds = ['cluster','pullback','multi']
const windowSize = 150

/** 从 150 根已收盘行情提取最后一个信号。滚动预热长度固定，重启后能复现相同的 EMA。 */
export function setup(bars, symbol, width = 0.01) {
  if (bars.length !== windowSize) throw Error('双均线历史不足')
  const result = moving(bars.map(row=>row[symbol][3]))
  if (!result) throw Error('双均线价格无效')
  const last = windowSize - 1
  const frame = i => {
    const values = result.lines.map(l=>l.values[i])
    const [ma,ema,mid,emid,long,elong] = values
    const hi = Math.max(...values), lo = Math.min(...values)
    const [,,low,close] = bars[i][symbol]
    if (!(low > 0 && low <= close)) throw Error('双均线最低价无效')
    return { ma,hi,lo,low,close,dense:(hi-lo)/close <= width,
      bear:ma < mid && mid < long && ema < emid && emid < elong }
  }
  const now = frame(last)
  const out = { ma:now.ma, bull:result.trend === '多头' && now.close > now.hi }
  // 倒查最近一次从密集带内或下方收上六线的事件，固定原密集区，避免止损随均线下移。
  for (let i = last; i >= last - 20; i--) {
    const f = frame(i)
    if (f.close <= f.hi || f.bear) continue
    const prev = frame(i-1)
    if (!prev.dense || prev.close > prev.hi || f.ma <= prev.ma) continue
    const zone = [prev,frame(i-2),frame(i-3)]
    if (!zone.every(z=>z.dense)) continue
    const top = Math.max(...zone.map(z=>z.hi))
    const bottom = Math.min(...zone.map(z=>z.lo))
    if (f.close <= top) continue
    if (i === last) return { ...out,breakout:{ stop:bottom,level:top } }
    // 先离开 MA20。第一次触及即消耗机会，跌破或当时未确认多头都不把第二次算首次。
    let away = f.low > f.ma
    for (let j = i+1; j <= last; j++) {
      const x = frame(j)
      if (x.close < bottom || x.close < x.ma) return out
      if (away && x.low <= x.ma) {
        if (j === last && result.trend === '多头' && x.close > x.ma) out.retest = { stop:x.ma,level:x.ma }
        return out
      }
      if (x.low > x.ma) away = true
    }
    return out
  }
  return out
}

/** 生成每根收盘时已知的形态。小时信号只取截止那一刻已经收完的 4H 方向。 */
export function prepare(bars, higher, width = 0.01) {
  if (!(width > 0 && width < 1)) throw Error('密集阈值无效')
  const stride = higher ? hour : 4*hour
  if (!bars.length || bars[0].t % stride) throw Error('双均线起点无效')
  return bars.map((bar,i)=>{
    if (bar.t !== bars[0].t + i*stride) throw Error('双均线时间轴有缺口')
    if (i < windowSize-1) return bar
    const segment = bars.slice(i+1-windowSize,i+1)
    const end = bar.t + stride
    const index = higher ? Math.floor((end-higher[0].t)/(4*hour))-1 : -1
    const big = higher?.[index]
    if (higher && (!big || big.t + 4*hour > end || big.t + 8*hour <= end)) throw Error('高周期对齐失败')
    const cues = {}
    for (const s of universe) {
      const cue = setup(segment,s,width)
      if (higher) cue.confirmed = !!big.cues?.[s]?.bull
      cues[s] = cue
    }
    return { ...bar,cues }
  })
}

/** 退出优先，按上一根收盘判断，下一根开盘成交。突破守原下沿，首次回踩守 MA20。 */
export function dualOrder(id, position, cue, close) {
  if (!cue || (id === 'multi' && cue.confirmed === undefined)) throw Error('缺少已收盘的双均线信号')
  if (position) {
    const floor = position.retest ? Math.max(position.stop,cue.ma) : position.stop
    if (close < floor) return { sell:position.retest ? '收盘跌破 20 线保护位' : '收盘跌破原密集区下沿' }
    if (close >= position.target) return { sell:'收盘达到 3R 目标' }
    return {}
  }
  if (id === 'multi' && !cue.confirmed) return {}
  const entry = id === 'cluster' ? cue.breakout : id === 'pullback' ? cue.retest : cue.breakout || cue.retest
  if (!entry) return {}
  const retest = entry === cue.retest
  return { buy:retest ? '首次回踩 MA20 收回' : '收盘突破六线密集区',...entry,retest }
}

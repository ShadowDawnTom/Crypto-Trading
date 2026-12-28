import { hour } from './assets.mjs'
import { experiments, strategies } from './engine.mjs'
import { backtest } from './portfolio.mjs'

// 在读取更早的币安历史之前固定名单。新数据不能悄悄换掉已经开始模拟的策略。
export const basket = ['slow','momentum','leaders']
const year = 365 * 6
const warm = 150
const day = 24 * hour

/** 对已查看的 Gate 样本执行筛选。每段都从现金开始，最近 180 天属于第二年，不能另算一年。 */
export function screen(bars, early) {
  const slices = [early, bars.slice(0,warm + year), bars.slice(-warm - year), bars.slice(-warm - 180 * 6)]
  return [...strategies,...experiments].map(({ id, name, rule }) => {
    const returns = slices.map(segment => backtest(segment,[id],true).ret)
    return { id, name:id === 'momentum' ? '14 日动量' : name, rule, returns,
      passed:returns.every(value => value > 0), chosen:basket.includes(id) }
  }).sort((a,b) => Number(b.chosen) - Number(a.chosen) || b.returns[3] - a.returns[3])
}

/** 以每日净值为起点，检查每个完整的 180 日持有窗口。相邻样本高度重叠，只用于展示起点敏感度。 */
function rolling(series) {
  const values = series.slice(180).map((r,i) => ((100 + r) / (100 + series[i]) - 1) * 100)
  return { count:values.length, positive:values.filter(r => r > 0).length, worst:Math.min(...values) }
}

/** 多段独立建账回放。不用外部历史筛选策略，缺样本或区间重叠时拒绝生成对照。 */
export function research(bars, early, reserve) {
  if (bars.length !== warm + 2 * year || early.length !== warm + year || reserve.length !== bars.length ||
      reserve.at(-1).t >= early[0].t || early.at(-1).t >= bars[0].t) throw Error('历史区间不完整或重叠')
  const rows = screen(bars,early)
  const periods = [
    ['近 180 天', bars.slice(-warm - 180 * 6)],
    ['近两年', bars],
    ['早期一年',early],
    ['跨所两年',reserve],
    ['其中第一年',reserve.slice(0,warm + year)],
    ['其中第二年',reserve.slice(-warm - year)]
  ]
  const runs = periods.map(([label,segment],i) => {
    const { series,...run } = backtest(segment,basket,true)
    const stress = backtest(segment,basket,true,true)
    return { label,source:i < 3 ? 'Gate' : '币安',start:segment[warm].t,end:segment.at(-1).t + day/6,
      ...run,stress:stress.ret,rolling:rolling(series),series:i === 1 ? series : undefined }
  })
  return { rows,runs }
}

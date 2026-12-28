import { delta, dot, escape, fmt, price, tabs } from './ui.mjs'

const date = t=>new Date(t).toISOString().slice(0,10)
const range = (a,b)=>date(a)+' 至 '+date(b-1)
const pct = n=>n==null?'—':fmt(n)+'%'
const money = n=>delta(n,'')
const pick = (key,items,value)=>tabs(key,items,value,'segment sim-tabs')
const metric = (label,value,sub)=>`<div><small>${label}</small><strong class="numeric">${value}</strong><span class="muted">${sub}</span></div>`
const table = (cols,rows,cls='')=>`<div class="scroll ${cls}"><table><thead><tr>${cols.map(c=>`<th>${c}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`
const flag = r=>r.checked?'<span class="pill positive">通过复核</span>':r.passed?'<span class="pill gold">仅过初筛</span>':'<span class="pill">未入围</span>'

// 新实验和原来的初筛结果分开放，旧报告缺少防守数据时仍可打开。
const studies = (report,current)=>report.defense ? pick('spot-id',[
  ...(report.turns?[['trio','三策略实测'],['turns','强弱拐点'],['pairs','配对研究']]:[]),
  ['defense','防守回测'],['watch','防守模拟盘'],[report.first,report.list.length+' 套初筛']
],current) : ''

/** 币种和参数不参与网页端重算，切换排序只改变展示，不重新挑选历史优胜者。 */
function rankings(list,state,active) {
  const passed = list.filter(r=>r.passed)
  const checked = list.filter(r=>r.checked)
  const groups = [...new Set(list.map(r=>r.group))]
  const options = [['checked','通过复核 '+checked.length],['passed','初筛 '+passed.length],['all','全部 '+list.length],
    ...groups.map(g=>[g,escape(g)])]
  const {spotGroup:group='checked',spotOrder:order='rank'} = state
  const rows = list.map((r,i)=>({...r,rank:i+1})).filter(r=>group==='checked'?r.checked:group==='passed'?r.passed:group==='all'||group===r.group)
  if (order==='risk') rows.sort((a,b)=>b.test.dd-a.test.dd)
  if (order==='annual') rows.sort((a,b)=>b.test.annual-a.test.annual)
  const body = rows.map(r=>`<tr class="${active.id===r.id?'spot-selected':''}">
    <td><button class="spot-name" data-spot-id="${escape(r.id)}"><small>${r.rank}</small>${escape(r.name)} ↗</button></td>
    <td>${delta(r.test.annual)}</td><td>${delta(r.test.dd)}</td><td>${delta(r.full.annual)}</td><td>${delta(r.full.dd)}</td>
    <td>${delta(r.test.stress)}</td><td>${delta(r.test.delay)}</td><td>${delta(r.gate)}</td><td>${pct(r.test.exposure)}</td><td>${flag(r)}</td>
  </tr>`).join('')
  return `<section class="panel research">
    <div class="panel-head"><h2>策略对照 <span class="count">${rows.length}</span></h2>
      ${pick('spot-order',[['rank','初筛排名'],['risk','回撤更小'],['annual','年化更高']],order)}</div>
    <div class="swing-options">${pick('spot-group',options,group)}</div>
    ${table(['排名 / 点击查看','复核年化','复核回撤','六年年化','六年回撤','双倍成本','推迟一天','Gate 一年','复核仓位','筛选'],body,'spot-table')}
    <div class="sim-note muted">排名仅用前四年，复核从空仓重新开始。双倍成本与推迟一天为复核期年化，Gate 使用最后一年日线单独重跑。仓位为每日收盘持仓占净值的平均值。</div>
    <details><summary>初筛、复核和成交假设</summary>
      <div class="sim-note muted">前四年须至少三年盈利，复合年化在 0 至 45% 之间，最大回撤不超过 12%，成交至少 12 次，双倍成本、延迟一天仍盈利。通过者按收益、回撤、最差年度和滚动盈利占比等排序。<br>
        后两年须分别盈利，年化低于 45%，最大回撤不超过 12%，两种压力测试和 Gate 最后一年均盈利。历史行情及其他实验已被查看过，复核仍有选择偏差。<br>
        BTC、ETH、SOL、BNB 为核心四币。十二币另含 XRP、LINK、ADA、LTC、DOGE、BCH、TRX、XLM。黄金组额外使用 PAXG。固定存续标的有幸存者偏差。<br>
        每套本金 100 万 USDT，现金零息。日线收盘决策，下次开盘先卖后买。单边手续费 0.10%、滑点 0.05%，单币当日成交不超过前 20 天日均额的 1%。未成交目标可延续到次日，期末按含费用卖价估值。回撤按币安 4H 收盘，盘中压力取同一根各持仓最低价同时发生的情景。<br>
        趋势条件为价格高于 MA100 且 30 日上涨。多窗口动量按 21、60、90 日分别加权 50%、30%、20%。风险席位按 14% 除以 20 日和 60 日年化波动较高值，最大 60%，再除以席位数。空位留现金。逆波动配置按 60 日波动倒数分配，总仓位上限 60%。</div>
    </details>
  </section>`
}

/** 跨年持仓不重置。复核曲线用五日采样，实际收益和回撤由服务器逐根计算。 */
function focus(report,r,state) {
  const {full:f,test:v,train,match,without} = r
  const checked = report.list.filter(r=>r.checked)
  const compare = state.spotCurve!=='peers'
  const lines = compare ? [
    {name:escape(r.name),values:r.curve,color:'#21cfa4'},
    {name:'同仓位 BTC',values:r.benchmark,color:'#edab52',dash:true}
  ] : [r,...checked.filter(o=>o.id!==r.id)].map((row,i)=>({
    name:escape(row.name),values:row.curve,color:['#21cfa4','#edab52','#789afa','#c78aff','#ef799a'][i%5]
  }))
  const chart = {lines,utc:true,end:report.end,interval:5*86400000}
  const scores = [['前四年',train],['后两年',v],['六年连续',f]].map(([name,run])=>`<tr>
    <td>${name}</td><td>${delta(run.ret)}</td><td>${delta(run.annual)}</td><td>${delta(run.dd)}</td>
    <td>${delta(run.lowDD)}</td><td>${pct(run.exposure)}</td><td>${pct(run.peakExposure)}</td><td>${run.orders}</td>
    <td>${pct(run.win)}</td><td>${fmt(run.charges,0)}</td></tr>`).join('')
  const html = `<section class="panel research" id="spot-study">
    <div class="panel-head"><h2>现货策略筛选 <span class="pill positive">零杠杆</span></h2>
      ${studies(report,report.first)}</div>
    <div class="legend muted">${report.list.length} 套策略 · ${checked.length} 套通过复核 · ${range(report.start,report.end)} UTC</div>
    <div class="swing-options">${pick('spot-id',[...checked,...(r.checked?[]:[r])].map(a=>[a.id,escape(a.name)]),r.id)}</div>
    <div class="sim-metrics">
      ${metric('六年复合年化',delta(f.annual),'累计收益 '+delta(f.ret))}
      ${metric('六年最大回撤',delta(f.dd),'盘中压力 '+delta(f.lowDD))}
      ${metric('后两年复合年化',delta(v.annual),'双倍成本 '+delta(v.stress))}
      ${metric('后两年最大回撤',delta(v.dd),'平均仓位 '+pct(v.exposure))}
    </div>
    <div class="sim-note">${flag(r)}　<b>${escape(r.name)}</b> · ${escape(r.rule)}
      <div class="muted">六年内滚动持有 365 天，${pct(f.positive)} 的窗口盈利，最差 ${delta(f.worst)}。最长连续 ${f.longest} 天收盘未回到净值高点。</div></div>
  </section>
  <section class="panel research">
    <div class="panel-head"><h2>后两年净收益 <small>${range(report.split,report.end)}</small></h2>
      ${pick('spot-curve',[['compare','同仓位对照'],['peers','复核通过组']],compare?'compare':'peers')}</div>
    <div class="legend">${lines.map(l=>`<button data-focus="${l.name}" aria-pressed="false">${dot(l.color)}${l.name} ${delta(l.values.at(-1))}</button>`).join('')}</div>
    <div id="plot" class="plot sim-plot" aria-label="现货策略复核期累计净收益走势"></div>
    <div class="sim-note muted">基准每周调回 ${pct(v.exposure)} BTC，其余持有 USDT，年化 ${delta(match.annual)}，回撤 ${delta(match.dd)}。仓位取自策略事后均值，仅供比较。全仓 BTC 同期年化 ${delta(report.btc.annual)}。
      ${without?`<div>最大盈利来源为 <b>${escape(without.leader)}</b>。禁止买入它并保留相应现金后，复核年化为 ${delta(without.annual)}，回撤 ${delta(without.dd)}。</div>`:''}</div>
  </section>
  ${rankings(report.list,state,r)}
  <section class="panel research">
    <div class="panel-head"><h2>${escape(r.name)} · 历史拆分</h2><small>100 万 USDT 起步 · 每年 12 月 26 日分界</small></div>
    <div class="spot-years">${f.years.map((v,i)=>`<div><small>${2021+i} 年度</small><b>${delta(v)}</b></div>`).join('')}</div>
    ${table(['分段','累计收益','复合年化','最大回撤','盘中压力','平均仓位','峰值仓位','成交数','卖出盈利率','费用与滑点'],scores)}
    <div class="sim-note muted">分段从现金开始，六年连续结果跨年保留仓位。卖出盈利率按实际卖出次数及加权成本计算，部分减仓单独计次。后两年分币净损益（USDT）</div>
    <div class="legend">${Object.entries(r.pnl).sort((a,b)=>b[1]-a[1]).map(([s,v])=>`<span>${escape(s)}　${money(v)}</span>`).join('')||'未交易'}</div>
    <details><summary>查看最后 10 笔模拟成交</summary>
      ${table(['日期','交易对','方向','数量','含滑点价格','含费金额'],r.recent.map(p=>`<tr><td>${escape(p.t)}</td><td>${escape(p.s)}/USDT</td>
      <td>${p.buy?'买入':'卖出'}</td><td>${fmt(p.qty,5)}</td><td>${price(p.price)}</td><td>${fmt(p.amount)}</td></tr>`).join(''))}
    </details>
  </section>`
  return {html,chart}
}

/** 将历史复核后追加的实验、短历史股币对照单列，避免与预先设定的长期排名混排。 */
function extras({extra,walk,stocks,last,end}) {
  const {full:f,test:v,variants} = extra
  return `<section class="panel research">
    <div class="panel-head"><h2>追加实验</h2><small>已查看历史结果 · 不参与主排名</small></div>
    <div class="sim-note"><b>各占一半</b>　每日合并双周期上涨与最近周一的弱市黄金目标，各占 50% 权重，未使用部分留现金。六年年化 ${delta(f.annual)}，回撤 ${delta(f.dd)}。后两年年化 ${delta(v.annual)}，回撤 ${delta(v.dd)}，双倍成本年化 ${delta(v.stress)}，Gate 最后一年 ${delta(extra.gate)}。</div>
    <div class="sim-note muted"><b>每年重选</b>　只用前四年选第一名，下一年独立回放。${walk.map((r,i)=>`${2025+i} 年度选中 ${escape(r.name)}，收益 ${delta(r.ret)}`).join('。')}。</div>
    <details><summary>双周期上涨 · 8 组动量周期敏感性</summary>${table(['短周期','长周期','后两年年化','最大回撤'],variants.map(x=>`<tr><td>${x.short} 日</td><td>${x.long} 日</td><td>${delta(x.annual)}</td><td>${delta(x.dd)}</td></tr>`).join(''))}</details>
  </section>
  <section class="panel research">
    <div class="panel-head"><h2>美股代币与 BTC 轮动</h2><small>Gate 现货 · ${range(last,end)}</small></div>
    ${table(['单独测试','净收益','最大回撤','平均仓位','限量次数','成交数'],stocks.map(x=>`<tr><td>${escape(x.name)}</td><td>${delta(x.ret)}</td><td>${delta(x.dd)}</td><td>${pct(x.exposure)}</td><td>${x.limited}</td><td>${x.orders}</td></tr>`).join(''))}
    <div class="sim-note muted">每周一比较 30 日涨幅，只买正收益的强者，目标仓位 20%。等分对照各 10%。使用代币自身行情，成交成本按主测试的三倍。低流动性可能使买卖分多日完成，期末估值不保证能一次清仓。</div>
  </section>`
}

const clock = t=>new Date(t).toISOString().slice(5,16).replace('T',' ')

/** 年内的单日回撤取当天六根 4H 中的最深跌幅，图例显示区间最差值，横轴按日结束时刻。 */
function riskPlot(report,key='drawdown') {
  const {main,previous,cut} = report.defense
  const draw = key==='drawdown', full = key==='full'
  const lines = [main,previous].map((r,i)=>({
    name:i?'原各半组合':'分级仓位',values:full?r.curve:draw?r.year.drawdown:r.year.curve,
    color:i?'#edab52':'#21cfa4',dash:!!i
  }))
  const chart = {lines,utc:true,end:report.end,interval:86400000}
  const label = draw?'2026 年内回撤':full?'六年累计收益':'2026 年内收益'
  const caption = draw?'每天显示最深的 4 小时收盘回撤，图例标出年内最大回撤。':'每日收盘按净值计算累计收益，图例标出期末收益。'
  const html = `<section class="panel research">
    <div class="panel-head"><h2>${label}</h2>
      ${pick('spot-risk',[['drawdown','年内回撤'],['year','年内收益'],['full','六年收益']],key)}</div>
    <div class="legend">${lines.map(l=>`<button data-focus="${l.name}" aria-pressed="false">${dot(l.color)}${l.name} ${delta(draw?Math.min(...l.values):l.values.at(-1))}</button>`).join('')}</div>
    <div id="plot" class="plot sim-plot" aria-label="${label}对照"></div>
    <div class="sim-note muted">${range(full?report.start:cut,report.end)} UTC · ${caption} 横轴标记日结时刻。</div>
  </section>`
  return {html,chart}
}

/** 按组合各自的峰谷期间比较，保留亏损方向及正向抵消，不能把整年盈亏当成本次跌幅的来源。 */
function riskAttribution(main,previous) {
  const period = y=>clock(y.peakAt)+' → '+clock(y.troughAt)
  const rows = [...new Set([...Object.keys(main.pnl),...Object.keys(previous.pnl)])].sort((a,b)=>(main.pnl[b]??0)-(main.pnl[a]??0))
  const sums = [main.pnl,previous.pnl,main.loss,previous.loss]
  const body = [...rows,'合计'].map(s=>`<tr><td>${escape(s)}</td>${sums.map(v=>`<td>${money(s==='合计'?Object.values(v).reduce((a,b)=>a+b,0):v[s]??0)}</td>`).join('')}</tr>`).join('')
  return `<section class="panel research">
    <div class="panel-head"><h2>2026 盈亏归因</h2><small>连续回测 · 单位 USDT</small></div>
    <div class="legend"><span>${dot('#21cfa4')} 分级仓位　${period(main)}</span><span>${dot('#edab52')} 原各半组合　${period(previous)}</span></div>
    ${table(['币种','新组合年内','原组合年内','新组合峰至谷','原组合峰至谷'],body)}
    <div class="sim-note">新组合在 ${main.curve.length-1} 天中有 ${main.flatDays} 天收盘空仓，平均仓位 ${pct(main.exposure)}。原组合平均仓位 ${pct(previous.exposure)}。
      ${main.net>main.initial && main.pnl.PAXG>0?`PAXG 占新组合年内净利润的 ${pct(100*main.pnl.PAXG/(main.net-main.initial))}。`:''}
      <div class="muted">各自从年内高点到最大回撤低点，时间均为 UTC。年初权益分别为 ${fmt(main.initial)} 和 ${fmt(previous.initial)} USDT。跨年保留持仓。</div></div>
  </section>`
}

/** 把所有压力测试和邻近参数放在同一张表的口径下，保留未达标结果。 */
function riskChecks({main,previous,checks,variants,venues}) {
  const cells = r=>[r.annual,r.dd,r.recent,r.recentDD,r.ret,r.yearDD,r.low].map(v=>`<td>${delta(v)}</td>`).join('')
  const rows = [{name:'分级仓位',...main},{name:'原各半组合',...previous},...checks]
  const cols = ['六年年化','六年回撤','2025 起年化','同期回撤','2026 收益','年内回撤','年内低点压力']
  const span = key=>{
    const values = variants.map(v=>v[key])
    return pct(Math.min(...values))+' 至 '+pct(Math.max(...values))
  }
  const [binance,gate] = venues
  return `<section class="panel research">
    <div class="panel-head"><h2>换个条件，还赚多少</h2><small>单边手续费 0.10% · 滑点 0.05%</small></div>
    ${table(['情景',...cols],rows.map(r=>`<tr><td>${escape(r.name)}</td>${cells(r)}</tr>`).join(''))}
    <div class="sim-note muted">2025 起按当年 1 月 1 日空仓独立重放。2026 列来自六年连续回测。低点压力假设同一根 4H 中各币同时触底。<br>
      2026 年初在两家交易所各以 100 万现金重跑，币安收益 ${delta(binance.ret)}，4H 回撤 ${delta(binance.dd)}，Gate 收益 ${delta(gate.ret)}，日线回撤 ${delta(gate.dd)}。交易所之间的行情高度相关。</div>
    <details><summary>${variants.length} 组相邻参数 · 六年年化 ${span('annual')}，2026 回撤 ${span('yearDD')}</summary>
      ${table(['波动预算','拿满额度所需涨幅','黄金上限',...cols],variants.map(r=>`<tr><td>${pct(100*r.risk)}</td><td>${pct(100*r.ramp)}</td><td>${pct(100*r.gold)}</td>${cells(r)}</tr>`).join(''),'spot-table')}
      <div class="sim-note muted">黄金波动预算随上限同比变化。比较已参考 2026 行情，所有组合使用相同历史，不能当作多次独立验证。</div>
    </details>
  </section>`
}

/** 明确区分长期复合年化、年内实际收益和新账户的观察期。 */
function defenseView(report,state) {
  const {main:r,previous:p} = report.defense
  const f = r.full
  const plot = riskPlot(report,state.spotRisk)
  const html = `<section class="panel research" id="spot-study">
    <div class="panel-head"><h2>现货分级仓位 <span class="pill gold">历史回测</span></h2>${studies(report,'defense')}</div>
    <div class="sim-metrics">
      ${metric('六年复合年化',delta(r.annual),'原各半组合 '+delta(p.annual))}
      ${metric('六年最大回撤',delta(r.dd),'原组合 '+delta(p.dd))}
      ${metric('2026 年内收益',delta(r.ret),'原组合 '+delta(p.ret))}
      ${metric('2026 年内最大回撤',delta(r.yearDD),'原组合 '+delta(p.yearDD))}
    </div>
    <div class="spot-years">${r.calendar.map((v,i)=>`<div><small>${2021+i} 年${i===5?'至 12/25':''}</small><b>${delta(v)}</b></div>`).join('')}</div>
    <div class="sim-note"><b>换个起点</b>　从 2022 年初投入，年化 ${delta(r.since22)}。从 2025 年初投入，年化 ${delta(r.recent)}。六年中最差的连续 365 天收益为 ${delta(f.worst)}。
      <div class="muted">${range(report.start,report.end)} UTC · 100 万 USDT 起步 · 纯现货，无杠杆。规则已参考 2026 年行情，未来表现请看防守模拟盘。</div></div>
    <details><summary>查看买卖规则、交易费用与持仓风险</summary>
      <div class="sim-note muted">BTC 站上 200 日均线且近 90 天上涨时，在 BTC、ETH、SOL、BNB 中只选站上 100 日均线且近 30 天上涨的币。单币目标最高 8%，四币合计最高 30%。<br>
        每个币分到 22% 波动预算的四分之一，除以 20、60 日年化波动较高者（最低按 10%）。先按单币和总额上限缩减，再按近 30 日涨幅逐步配置，涨 7.5% 用一半，涨到 15% 用满。<br>
        BTC 不高于 100 日均线，且 PAXG 高于其 100 日均线、近 30 天上涨时，独立配置 PAXG，仓位取 4% 除以波动率，目标最高 20%。剩余 USDT 零利息。<br>
        日线收盘判断，次日开盘成交。每日每币最多交易此前 20 日均成交额的 1%，实际仓位可因价格和流动性偏离目标。六年平均仓位 ${pct(f.exposure)}，峰值 ${pct(f.peakExposure)}，成交 ${f.orders} 次，费用与滑点合计 ${fmt(f.charges)} USDT。<br>
        六年累计 ${delta(f.ret)}，按减仓次数计算的卖出盈利率 ${pct(f.win)}。最长连续 ${f.longest} 天日末未回到此前的 4H 净值高点。</div>
    </details>
  </section>`
  return {chart:plot.chart,html:html+plot.html+riskAttribution(r.year,p.year)+riskChecks(report.defense)}
}

/** 只展示服务端截至完整日的快照。启动前的参考信号不能当成交，也不展示回测收益。 */
function watchView(report,book) {
  const head = `<section class="panel research" id="spot-study"><div class="panel-head">
    <h2>防守模拟盘 <span class="pill blue">纯现货</span></h2>${studies(report,'watch')}</div>`
  if (!book?.start) return {chart:null,html:head+'<div class="sim-note">暂未取得防守模拟账本，请检查本地服务状态。</div></section>'}
  const waiting = book.end<book.start, settled = book.end>book.start
  const status = book.paused?'同步暂停 · 保留上次快照':waiting?'等待起算':settled?'按日结算':'等待首日收盘'
  const weights = w=>Object.entries(w).filter(([,v])=>v>0).map(([s,v])=>`${escape(s)} ${pct(v*100)}`).join('　') || '全部 USDT'
  const fills = book.fills.map(p=>`<tr><td>${date(p.t)}</td><td>${escape(p.s)}/USDT</td><td>${p.buy?'买入':'卖出'}</td>
    <td>${fmt(p.qty,5)}</td><td>${price(p.price)}</td><td>${fmt(p.amount)}</td></tr>`).join('')
  const html = head+`<div class="legend"><span class="pill ${book.paused?'negative':waiting?'gold':'positive'}">${status}</span>
    <small>起算 ${date(book.start)} 00:00 UTC · 本金 ${fmt(book.capital,0)} USDT</small></div>
    <div class="sim-metrics">
      ${metric('模拟权益',fmt(book.net),'USDT · 预扣离场成本')}
      ${metric('启动后收益',delta(book.ret),'年内 '+delta(book.ytd))}
      ${metric('启动后最大回撤',delta(book.dd),'按 4H 收盘计算')}
      ${metric('可用现金',pct(100*book.cash/book.net),'累计成交 '+book.orders+' 笔')}
    </div>
    <div class="sim-note"><b>日结持仓</b>　${weights(book.weights)}<br>
      <b>${waiting||book.paused?'历史参考':'下次目标'}</b>　${weights(book.target)}
      <div class="muted">最近完整行情截至 ${date(book.end)} 00:00 UTC。只用日线收盘信号，下一日开盘模拟成交，当天结束后才显示。${settled?'':'首份日结在 '+date(book.start+86400000)+' 00:00 UTC 后生成。'}</div></div>
  </section>
  <section class="panel research">
    <div class="panel-head"><h2>模拟成交</h2><small>最近 8 笔 · USDT</small></div>
    ${fills?table(['日期','交易对','方向','数量','含滑点价格','含费金额'],fills):'<div class="sim-note muted">尚无模拟成交。只记录起算日及之后的交易。</div>'}
    <div class="sim-note muted">本地服务每 10 分钟检查一次币安现货数据。中断后按完整日补算，缺失行情时暂停。模拟盘独立记账，不接入真实账户。</div>
  </section>`
  return {html,chart:null}
}

// 时间轴使用 BTC 每天的开盘价及最后收盘价。底色从信号可执行时才改变，不倒推到此前的极值。
function turningPrices(q,r) {
  const hi = Math.max(...q.btc), lo = Math.min(...q.btc)
  const x = t=>1000*(t-q.from)/(q.end-q.from)
  const y = price=>174-160*(price-lo)/Math.max(hi-lo,1)
  const path = q.btc.map((p,i)=>`${i?'L':'M'}${(i*1000/(q.btc.length-1)).toFixed(2)},${y(p).toFixed(2)}`).join(' ')
  const bands = r.changes.map((e,i)=>{
    const until = r.changes[i-1]?.t??q.end
    return `<rect x="${x(e.t)}" width="${x(until)-x(e.t)}" height="188" fill="var(--${e.active?'up':'down'})" opacity=".15">
      <title>${date(e.t)} 至 ${date(until-1)} · ${e.active?'偏强':'偏弱'} · 起点 $${fmt(q.btc[(e.t-q.from)/86400000],0)}</title></rect>`
  }).join('')
  return `<div class="turn-prices"><span class="tag">$${fmt(hi,0)}</span><span class="tag">$${fmt(lo,0)}</span>
    <svg viewBox="0 0 1000 188" preserveAspectRatio="none" role="img" aria-label="BTC 价格和开盘时已知的强弱信号">
      ${bands}<path d="${path}" fill="none" stroke="var(--txt)" vector-effect="non-scaling-stroke" stroke-width="1.5" pointer-events="none"/>
    </svg><div class="axis"><small>2025.01</small><small>07</small><small>2026.01</small><small>07</small><small>12.25</small></div></div>`
}

const direction = active=>active?'<span class="pill positive">偏强</span>':'<span class="pill negative">偏弱</span>'
const hits = v=>v.hit+' / '+v.n

/** 消息只链接到采样时允许的域名，复盘保留相反方向和未走满七天的记录。 */
function turnDetail(q,r) {
  const points = r.changes.filter(e=>!e.first)
  const newsLink = (url,text)=>/^https:\/\/(?:www\.)?bitcoinmagazine\.com\//.test(url)
    ? `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${text} ↗</a>` : text
  const changes = points.map(e=>`<tr><td>${date(e.t)}</td><td>${direction(e.active)}</td>
    <td>${fmt(q.btc[(e.t-q.from)/86400000])}</td><td>${e.breadth}/12</td>
    <td>${newsLink(e.links[0],'正 '+e.up)}　${newsLink(e.links[1],'负 '+e.down)}</td>
    <td>${e.bp>0?'+':''}${e.bp} bp</td>
    <td>${Object.entries(e.w).map(([s,v])=>escape(s)+' '+pct(100*v)).join(' · ')||'现金'}</td>
    <td>${delta(e.move)}</td><td>${e.move==null?'待观察':(e.active?e.move>0:e.move<0)?'命中':'偏差'}</td></tr>`).join('')
  return `<section class="panel research" id="turn-signal">
    <div class="panel-head"><h2>${escape(r.name)} · BTC 强弱区间</h2>
      <small>${dot('var(--up)')} 偏强　${dot('var(--down)')} 偏弱　·　白线为 BTC 价格</small></div>
    <div class="legend"><b>转强后上涨 ${hits(r.strong)}</b>　<b>转弱后下跌 ${hits(r.weak)}</b>　<span class="muted">观察 7 天 · 合计 ${pct(r.hit)}</span></div>
    ${turningPrices(q,r)}
    <div class="sim-note"><b>转强条件</b>　${escape(r.rule)}。${escape(r.media)}，连续 ${r.confirm} 日满足才转强，连续 ${r.confirm} 日不满足才转弱。
      <div class="muted">${escape(r.asset)} · ${escape(r.risk)} · 目标上限 ${r.size}% · 成交延迟一天后年化 ${delta(r.delay)}，去掉黄金后年化 ${delta(r.noGold)}。转弱只调整现货仓位。</div>
      ${r.variants.map(v=>`${escape(v.name)} ${delta(v.annual)}`).join('　')} <small>其余条件相同时的年化</small>
    </div>
    <details><summary>逐次核对 ${points.length} 个转折 · 消息原文与 7 天结果</summary>
      ${table(['可用日 UTC','信号','BTC 开盘价','站上 MA50','三日标题样例','利率变动','目标','BTC 后 7 天','方向'],changes,'spot-table')}
      <div class="sim-note muted">信号以次日开盘为起点，到第七日收盘判断，持平记偏差，样本末未满七天不计。区间可能重叠。纯行情规则也展示当时消息，未参与判断。底色表示风险状态，交易还受币种筛选和成交额限制。</div>
    </details>
  </section>`
}

/** 每一种信号只显示一条规则，按所选名单顺序查看，点击时不重排。 */
function topTen(q,rows,active) {
  const body = rows.map((r,i)=>`<tr class="${r===active?'spot-selected':''}">
    <td><button class="spot-name" data-turn-pick="${i}" aria-pressed="${r===active}"><small>${i+1}</small>${escape(r.name)} ↘</button></td>
    <td>${direction(r.current.active)}</td><td>${escape(r.media)}</td><td>${delta(r.annual)}</td><td>${delta(r.prior)}</td><td>${delta(r.year)}</td><td>${delta(r.yearDD)}</td>
    <td>${delta(r.dd)}</td><td>${pct(r.hit)} · ${r.n} 次</td><td>${pct(r.win)} · ${r.closed} 笔</td><td>${delta(r.stress)}</td>
    <td>${r.passed?'通过':'未通过'}</td></tr>`).join('')
  return `<section class="panel research">
    <div class="panel-head"><h2>十条规则</h2><small>点名称复盘 BTC 转折 · 同类信号只留一组</small></div>
    ${table(['信号','期末','消息条件','年化','2025 收益','2026 收益','年内回撤','全段回撤','7 天命中','平仓胜率','双倍成本','筛选'],body,'spot-table turn-table')}
    <div class="sim-note muted">胜率按单币从开仓到清仓合并计算，未平仓不计。方向命中只看 BTC。${q.trials.length} 组配置中 ${q.passed} 组达到分年均盈利、全段回撤不超过 8%、2026 回撤不超过 3%、双倍成本后盈利、至少 8 次平仓和 12 次有效转折的门槛。</div>
  </section>`
}

/** 单独展示兼顾方向命中和平仓胜率的候选，避免把事后胜率筛选混入提前确定的名单。 */
function precisionView(p) {
  if (!p) return ''
  const r = p.rule
  return `<section class="panel research">
    <div class="panel-head"><h2>兼顾方向与胜率</h2><small>两年事后比较 · ${p.count} 组满足额外条件</small></div>
    <div class="sim-note"><b>${escape(r.name)} · ${escape(r.asset)} · ${escape(r.media)}</b>　${escape(r.rule)}，连续 ${r.confirm} 日确认，${escape(r.risk)}。
      <div class="muted">在通过筛选的配置中，要求方向命中与平仓胜率均至少 55%，两类样本各至少 20 次，取年化最高的一条再改变仓位。转强命中 ${hits(r.strong)}，转弱命中 ${hits(r.weak)}，合计 ${pct(r.hit)}。基础预算移除 PAXG 后年化 ${delta(r.noGold)}。</div></div>
    ${table(['目标预算','年化','全段回撤','2025 收益','2026 收益','年内回撤','平仓胜率','双倍成本','延迟一天'],p.budgets.map(b=>`<tr><td>${Math.round(100*b.budget)}% · ${b.limit==='常规'?'常规':'波动上行减仓'}</td>
      <td>${delta(b.annual)}</td><td>${delta(b.dd)}</td><td>${delta(b.prior)}</td><td>${delta(b.year)}</td><td>${delta(b.yearDD)}</td><td>${pct(b.win)} · ${b.wins}/${b.closed}</td><td>${delta(b.stress)}</td><td>${delta(b.delay)}</td></tr>`).join(''))}
    <div class="sim-note muted">基础目标上限 ${r.size}%，调整后总目标仍不超过 50%。改变仓位可能改变部分成交和清仓次数。此处使用与十条规则相同的数据。</div>
  </section>`
}

/** 汇总配对实验的差值，防止只看恰好受益的规则。 */
function newsEvidence(q) {
  const l = q.latest
  return `<section class="panel research">
    <div class="panel-head"><h2>新闻能改善判断吗</h2><small>${escape(q.source)} · ${fmt(q.covered,0)} 条记录 · ${q.meetings.length} 份美联储声明</small></div>
    ${table(['只改变消息条件','年化改善','回撤减小','年化变化中位数'],q.effects.map(e=>`<tr><td>${escape(e.name)}</td><td>${e.better} / ${e.count}</td><td>${e.safer} / ${e.count}</td><td>${delta(e.median,' 个百分点')}</td></tr>`).join(''))}
    <div class="sim-note">截至 ${date(q.end)} 00:00 UTC，过去三个完整日的标题中偏正 ${l.up} 条、偏负 ${l.down} 条，近 30 日最后一次利率调整 ${l.bp} 个基点，综合得分 ${l.score}。站上 MA50 的币有 ${l.breadth}/12。
      <div class="muted">正面条数减负面条数，最近 30 日最后一次决议降息加一、加息减一、其余为零。“负面回避”要求得分不低于零，“正面确认”要求大于零。标题可能是在描述已有涨跌，利率方向也未反映预期差。</div></div>
    <details><summary>查看新闻时点、来源与计算限制</summary>
      <div class="sim-note muted">使用单一英文媒体 <a href="https://bitcoinmagazine.com/" target="_blank" rel="noopener noreferrer">Bitcoin Magazine ↗</a> 的公开记录，含评论和视频。按发表与最后修改时间较晚者推迟到次日使用，含预热共有 ${q.moved} 条跨日推迟。回测中有 ${q.empty} 天无可用记录，按零条处理，不能推断当天没有消息。无法还原历史初版，关键词会误判，第一条有方向的标题出现在 2025 年 2 月。<br>
        利率声明按美联储发布日期的下一 UTC 日启用。以下链接指向官方原文。</div>
      <div class="legend">${q.meetings.map(m=>`<a href="${escape(m.url)}" target="_blank" rel="noopener noreferrer">${date(m.at-86400000)} · ${m.bp} bp</a>`).join('')}</div>
    </details>
  </section>`
}

const mixName = m=>`前 ${m.count} 条 · ${m.limit==='波动上行'?'波动上行减仓':m.limit} · ${Math.round(m.budget*100)}% 预算`

/** 组合比较复用同一份持仓上限和成本，点击一行更换首页对照。 */
function alternatives(mixes,m) {
  const body = mixes.map((v,i)=>`<tr class="${v===m?'spot-selected':''}">
    <td><button data-mix-pick="${i}" class="spot-name" aria-pressed="${v===m}">${mixName(v)} ↗</button></td>
    <td>${delta(v.annual)}</td><td>${delta(v.dd)}</td><td>${delta(v.prior)}</td><td>${delta(v.year)}</td>
    <td>${delta(v.yearDD)}</td><td>${delta(v.stress)}</td><td>${delta(v.delay)}</td><td>${pct(v.peakExposure)}</td>
    <td>${pct(v.win)}</td></tr>`).join('')
  return `<section class="panel research">
    <div class="panel-head"><h2>组合仓位对照</h2><small>点名称切换顶部曲线 · 纯现货 · 只用自有现金</small></div>
    ${table(['规则数与预算','年化','回撤','2025 收益','2026 收益','年内回撤','双倍成本','延迟一天','峰值仓位','平仓胜率'],body,'spot-table')}
    <div class="sim-note muted">预算以各规则目标仓位的平均值为基数。150% 预算指原目标的 1.5 倍，合计目标始终不超过净值 50%。价格漂移和成交限制会使实际仓位偏离目标。<br>
      波动上行时按 60 日波动除以 20 日波动缩仓，不增仓。限制集中时黄金最高 30%，其他单币最高 10%。两周转负时该币减半。币仓保守时仅增加黄金预算。</div>
    <details><summary>复盘和排名方法</summary><div class="sim-note muted">每个组合从 100 万 USDT 空仓开始。每日 UTC 收盘后生成指令，次日开盘按合并目标成交，单边手续费和滑点合计约 0.15%，每币当日不超过前 20 日日均额的 1%。回撤按 4 小时收盘，年初只重置回撤基准。低点压力假设各币在同根同时触底。<br>
      强势时配置 BTC，或在高于 MA100 且月涨的 BTC、ETH、SOL、BNB 中分四份，或只取波动最低的两币分两份。单币权重为 16% 除以波动率后按策略上限截断，再除以份数。弱势时留现金，黄金组在 PAXG 高于 MA100 且月涨时按 5% 除以波动率配置，最高为策略上限。波动率取 20 日和 60 日年化较高者，最低 10%。<br>
      15 类信号分别匹配 3 种币池、3 个消息条件、1 或 3 日确认、2 种防守和 20% 或 35% 上限。只看 2025 时综合年化、回撤、方向命中和样本数排名；两年复盘额外考虑分年稳定性、成本和 2026 回撤，优先过门槛的配置。规则设计与组合预算都看过历史，存在过拟合风险。</div></details>
  </section>`
}

/** 切换名单只改变复盘区，独立模拟账户始终执行启动时冻结的防守策略。 */
function turnView(report,state) {
  const q = report.turns
  const key = state.turnSet==='frozen'?'frozen':'selected'
  const rows = q[key].map(i=>q.list[i])
  const r = rows[state.turnPick]??rows[0]
  const mixes = q.mixes[key]
  const m = mixes[state.mixPick]??mixes[3]
  const vote = q.consensus[key]
  const lines = [
    {name:'现货组合',values:m.curve,color:'#21cfa4'},
    {name:escape(r.name),values:r.curve,color:'#edab52',dash:true}
  ]
  const chart = {lines,utc:true,end:q.end,interval:86400000}
  const html = `<section class="panel research" id="spot-study">
    <div class="panel-head"><h2>强弱拐点 <span class="pill gold">历史研究</span></h2>${studies(report,'turns')}</div>
    <div class="swing-options">${pick('turn-set',[['selected','两年复盘选十条'],['frozen','仅按 2025 年选']],key)}</div>
    <div class="sim-metrics">
      ${metric('组合复合年化',delta(m.annual),'累计收益 '+delta(m.ret))}
      ${metric('全段最大回撤',delta(m.dd),'峰值仓位 '+pct(m.peakExposure))}
      ${metric('2026 年内收益',delta(m.year),'2025 全年 '+delta(m.prior))}
      ${metric('2026 年内回撤',delta(m.yearDD),'低点压力 '+delta(m.low))}
    </div>
    <div class="sim-note"><b>${mixName(m)}</b>　目标总仓位 ≤ 50% · 平仓盈利 ${m.wins}/${m.closed}（${pct(m.win)}） · 双倍成本年化 ${delta(m.stress)} · 延迟一天 ${delta(m.delay)}
      <div class="muted">${key==='frozen'?'名单顺序只用 2025 年评分，2026 年沿用原配置，组合预算另行比较。':'选取规则时已参考 2026 年表现。切换到“仅按 2025 年选”，可查看提前确定名单的结果。'}组合只做回测，防守模拟盘独立运行。</div></div>
  </section>
  <section class="panel research">
    <div class="panel-head"><h2>累计净收益</h2><small>${range(q.from,q.end)} UTC · 现货零杠杆</small></div>
    <div class="legend">${lines.map(l=>`<button data-focus="${l.name}" aria-pressed="false">${dot(l.color)}${l.name} ${delta(l.values.at(-1))}</button>`).join('')}</div>
    <div id="plot" class="plot sim-plot" aria-label="现货组合和所选规则的累计净收益"></div>
    <div class="sim-note muted">2026 年净贡献（USDT）　${Object.entries(m.pnl).sort((a,b)=>b[1]-a[1]).map(([s,v])=>escape(s)+' '+money(v)).join('　')}</div>
  </section>
  <section class="panel research">
    <div class="panel-head"><h2>期末判断　<span class="up">${vote.count} 强</span> · <span class="down">${10-vote.count} 弱</span></h2><small>${date(q.end)} 00:00 UTC 快照</small></div>
    <div class="sim-note">多数方向转强后 BTC 7 天上涨 ${hits(vote.strong)}，转弱后下跌 ${hits(vote.weak)}，合计命中率 ${pct(vote.hit)}。五比五时维持原方向。<br>
      <span class="muted">最近一次已进入回测的多数转向为 ${date(vote.last.t)} ${direction(vote.last.active)}，随后七天 BTC ${delta(vote.last.move)}。多数方向只作观察，组合按各规则分别给出的目标仓位交易。</span></div>
  </section>
  ${topTen(q,rows,r)}${turnDetail(q,r)}${key==='selected'?precisionView(q.precision):''}${newsEvidence(q)}${alternatives(mixes,m)}`
  return {html,chart}
}

/** 配对只是历史压力测试。模拟借用费与真实永续费率分开，不能以估值冒充可成交价格。 */
function pairView(report) {
  const [small,large] = report.gtc
  const body = report.pairs.map(r=>`<tr><td>${escape(r.name)}</td><td>${date(r.from)}</td>
    <td>${delta(r.annual)}</td><td>${delta(r.dd)}</td><td>${delta(r.stress)}</td><td>${pct(r.peak)}</td>
    <td>${r.limited}</td><td>${r.over?'敞口超限':r.exitLimited?'退出受限':'未触限'}</td></tr>`).join('')
  return {chart:null,html:`<section class="panel research" id="spot-study">
    <div class="panel-head"><h2>配对研究 <span class="pill gold">仅历史假设</span></h2>${studies(report,'pairs')}</div>
    <div class="sim-note">使用现货价格计算多空价差，未核实可借币量。空头按年费 5% 估算，压力情景为 15%。不进入现货模拟盘。<br>
      <span class="muted">斜线表示每日根据过去 30 日涨幅多强空弱，写明多空的为固定方向。五币篮子等权持有 SOL、BNB、XRP、LINK、ADA。</span></div>
    ${table(['组合','开始日期','年化','最大回撤','高借费年化','名义峰值','受限天数','退出检查'],body)}
    <div class="sim-note muted">均截至 ${date(report.end-1)}。BTC 及山寨币用币安 4H，MSTRx 用 Gate 日线。每腿目标最多 25%，空头卖出款不可用，成交按单边 0.15% 成本和前 20 日日均额的 1% 限额估算。名义峰值为两腿绝对市值之和除以净值。期末超过剩余限额时只能估值。</div>
  </section>
  <section class="panel research">
    <div class="panel-head"><h2>多 MSTRx · 空 GTC</h2><small>${range(small.from,small.to)} UTC · 按历史资金费率</small></div>
    <div class="sim-note">此处按 GTC 为 Gitcoin 研究，MSTRx 为 Gate 股票代币，空腿使用币安永续合约。每边预置 50 万 USDT，禁止跨账户挪用。两种方案期末退出均受限。</div>
    ${table(['单腿目标','年收益','日末回撤','同成交去掉资金费','净资金费 USDT','费用滑点','调仓受限','空腿峰值风险'],[small,large].map((r,i)=>`<tr>
      <td>${i?'25%':'5%'}</td><td>${delta(r.ret)}</td><td>${delta(r.dd)}</td><td>${delta(r.withoutFunding)}</td>
      <td>${money(r.funding)}</td><td>${fmt(r.fees)}</td><td>${r.limited} 天</td><td>${pct(r.shortPeak)}</td></tr>`).join(''))}
    <div class="sim-note muted">资金费按历史每次结算时的持仓和标记价计入。空腿峰值风险按小时最高标记价下的空头名义金额除以该所权益计算。25% 组峰值超过 100%，存在强平风险，已排除。未重建维持保证金和强平过程，不能将这组结果视为可执行收益。</div>
  </section>`}
}

const beijing = t=>new Date(t+8*3600000).toISOString().slice(0,19).replace('T',' ')
const position = weights=>Object.entries(weights).filter(([,w])=>w>0).map(([s,w])=>escape(s)+' '+pct(100*w)).join(' · ') || '全部 USDT'
const gain = (net,seed)=>delta(100*(net/seed-1))

/** 卡片先显示启动后的盈亏，原回测单列，避免把历史胜率当作已实现收益。 */
function accountCard(a,i) {
  const h = a.history
  const reason = a.count>1 ? a.count+' 条规则平均分仓' : a.name==='效率四币' ? '趋势效率 · 消息过滤 · 3 日确认' : 'BTC 回撤收窄 · 站上 20 日线'
  return `<article><div class="trio-line"><h3><small>0${i+1}</small> ${escape(a.name)}</h3>
    <span class="pill ${Object.keys(a.held).length?'positive':''}">${Object.keys(a.held).length?'持仓中':'空仓'}</span></div>
    <small>${reason}</small>
    <div class="trio-line trio-net"><strong>${fmt(a.net)}</strong>${gain(a.net,a.seed)}</div>
    <div class="trio-line"><span>累计盈亏</span>${money(a.net-a.seed)}</div>
    <div class="trio-line"><span>最大回撤</span>${delta(a.dd)}</div>
    <div class="trio-line"><span>成交 ${a.orders} 笔 · 平仓 ${a.closed} 次</span>胜率 ${pct(a.closed?100*a.won/a.closed:null)}</div>
    <div class="trio-line"><span>偏强规则 ${a.active}/${a.count}</span>仓位 ${pct(100*(1-a.cash/a.net))}</div>
    <div class="trio-pos">${position(a.held)}</div>
    <small class="trio-history">回测年化 ${pct(h.annual)} · 回撤 ${pct(h.dd)} · 胜率 ${pct(h.win)}</small>
  </article>`
}

/** 一天只有一条净值记录，未收盘的当日数值会继续变化。停更时仍显示上次对账成功的状态。 */
function trioPage(report,book) {
  const title = `<section class="panel research" id="spot-study"><div class="panel-head">
    <h2>三策略实测 <span class="pill blue">现货模拟</span></h2>${studies(report,'trio')}</div>`
  if (!book?.started) return {chart:null,html:title+'<div class="sim-note">'+escape(book?.message || '等待三策略模拟盘同步')+'</div></section>'}
  const {accounts,signal,preview,at,net,capital} = book
  const sum = key=>accounts.reduce((v,a)=>v+a[key],0)
  const paused = book.paused || Date.now()-at>180000
  const next = book.decided+86400000
  const fills = accounts.flatMap(a=>a.fills.map(f=>({...f,name:a.name}))).sort((a,b)=>b.at-a.at)
    .slice(0,10).map(f=>`<tr><td>${beijing(f.at)}</td><td>${escape(f.name)}</td><td>${escape(f.s)}/USDT</td>
      <td>${f.buy?'买入':'卖出'}</td><td>${fmt(f.qty,6)}</td><td>${price(f.price)}</td><td>${fmt(f.amount)}</td></tr>`).join('')
  const days = book.days.slice().reverse().map((r,i)=>`<tr><td>${date(r.t)}${i?'':' · 盘中'}</td>
    ${r.values.map((v,j)=>`<td>${gain(v,accounts[j].seed)}</td>`).join('')}<td>${fmt(r.net)}</td><td>${money(r.net-capital)}</td></tr>`).join('')
  const stats = n=>`偏正 ${n.up} 条 · 偏负 ${n.down} 条 · 利率调整 ${n.bp>0?'+':''}${n.bp} 基点 · 综合 ${n.score} 分`
  const waiting = signal && accounts.every(a=>!Object.keys(a.target).length)
  const html = title+`<div class="legend"><span class="pill ${paused?'negative':'positive'}">${paused?'暂停更新':'运行中'}</span>
      <small>北京时间 · 启动 ${beijing(book.started)}　最近估值 ${beijing(at).slice(5)}　${next<=at?'等待本日决策':'下次判断 '+beijing(next).slice(5,16)}</small></div>
    ${book.message?`<div class="sim-note warn">${escape(book.message)}</div>`:''}
    <div class="sim-metrics">
      ${metric('总权益 · USDT',fmt(net),'初始本金 '+fmt(capital,0))}
      ${metric('启动后收益',gain(net,capital),'净盈亏 '+money(net-capital)+' USDT')}
      ${metric('最大回撤',delta(book.dd),'按每次有效报价估值')}
      ${metric('现金比例',pct(100*sum('cash')/net),'成交 '+sum('orders')+' 笔 · 成本 '+fmt(sum('fees')))}
    </div>
    <div class="trio-cards">${accounts.map(accountCard).join('')}</div>
    <div class="sim-note">${signal?`<b>最近判断　${beijing(signal.at).slice(5,16)}</b>　12 个币中有 ${signal.breadth} 个站上 50 日线。${waiting?'三组均未选出符合条件的标的，目标为现金。':''}
      <br><span class="muted">当次消息　${stats(signal.news)}</span>`:'尚无完整日信号，等待数据同步。'}
      <br><b>下次判断参考</b>　${preview?`${book.newsOK?'':'上次快照 · '}${beijing(preview.at).slice(5,16)} · ${stats(preview)}`:'等待消息同步'}　<a href="#news">查看市场新闻 ↗</a>
    </div>
    <details><summary>入选条件、持仓目标和消息来源</summary><div class="sim-note muted">
      回测区间 ${range(report.turns.from,report.turns.end)} UTC。两年各自收益为正，2026 年回撤不超过 3%，全期回撤不超过 8%，加倍成本和晚一天成交后仍盈利。三个组内分别按年化取第一，属于事后筛选。<br>
      ${accounts.map(a=>escape(a.name)+' 目标　'+position(a.target)).join('<br>')}<br>
      只做 BTC、ETH、SOL、BNB、PAXG 现货，不借贷。每次成交计 0.10% 手续费和 0.05% 滑点，按报价估值。完全卖出才计一次胜负。<br>
      每天北京时间 08:00 后用已收盘日线判断。消息分取 Bitcoin Magazine 近三日偏正减偏负标题数，近 30 日最新一次美联储决议降息加一分、加息减一分。跌深修复只看行情。中文快讯的阅读评分不参与下单。
    </div></details>
  </section>
  <section class="panel research"><div class="panel-head"><h2>每日跟踪</h2><small>近 14 天 · 自启动累计收益 · 每日 08:00 换日</small></div>
    ${table(['交易日',...accounts.map(a=>escape(a.name)),'总权益 USDT','累计盈亏 USDT'],days)}
  </section>
  <section class="panel research"><div class="panel-head"><h2>模拟成交</h2><small>最近 10 笔 · USDT</small></div>
    ${fills?table(['北京时间','策略','交易对','方向','数量','含滑点价格','含费金额'],fills):'<div class="sim-note muted">尚无成交。出现持仓信号后，按当时取得的现货报价模拟买卖。</div>'}
    <div class="sim-note muted">本机服务约每分钟估值。关机或休眠期间不补单，已跳过 ${book.missed} 个交易日。没有真实资金往来。</div>
  </section>`
  return {html,chart:null}
}

export function spotView(report,state,book,trio) {
  if (report.turns && state.spotId==='trio') return trioPage(report,trio)
  if (report.turns && state.spotId==='turns') return turnView(report,state)
  if (report.pairs && state.spotId==='pairs') return pairView(report)
  if (report.defense && state.spotId==='watch') return watchView(report,book)
  if (report.defense && (!state.spotId || state.spotId==='defense')) return defenseView(report,state)
  const active = report.list.find(r=>r.id===state.spotId)??report.list[0]
  const {chart,html} = focus(report,active,state)
  return {chart,html:html+extras(report)}
}

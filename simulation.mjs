import { hour } from './assets.mjs'
import { coinIcon } from './coins.mjs'
import { delta, dot, escape, fmt, info, price, stamp, tabs } from './ui.mjs'

// 旧账本的成交字段可能缺失。数字也要先校验，避免格式化函数原样输出字符串。
const amount = (n, digits = 2) => Number.isFinite(n) ? fmt(n, digits) : '—'
const quote = n => Number.isFinite(n) ? price(n) : '—'
const change = (n, unit) => Number.isFinite(n) ? delta(n, unit) : '—'
const when = t => Number.isFinite(t) ? stamp(t) : '—'
const weight = a => a.net > 0 ? amount(100 * (a.net - a.cash) / a.net) + '%' : '—'
const asset = symbol => `<span class="sim-meta">${coinIcon(symbol, 19)}<b>${escape(symbol)}</b></span>`
const metric = (label, value, note) => `<div><small class="muted">${label}</small><strong class="numeric">${value}</strong><span class="muted">${note}</span></div>`

/** 一份子账户只显示一次净值。每个持仓占一行，浮盈亏按最新报价与成交价之差计算。 */
function accountRows(account, name, markets, startedAt) {
  const positions = Object.entries(account.positions)
  const span = Math.max(positions.length, 1)
  const summary = `<td rowspan="${span}"><b>${name}</b></td>
    <td rowspan="${span}">${amount(account.net)}</td>
    <td rowspan="${span}">${change(100 * (account.net / account.capital - 1))}</td>
    <td rowspan="${span}">${amount(account.cash)}</td>
    <td rowspan="${span}">${weight(account)}</td>`
  if (!positions.length) return `<tr>${summary}<td colspan="6" class="muted">空仓</td></tr>`
  return positions.map(([symbol, p], i) => {
    const last = markets[symbol]?.q?.last
    return `<tr>${i === 0 ? summary : ''}
      <td>${asset(symbol)}</td><td>${amount(p.qty, 6)}</td>
      <td>${quote(p.price)}</td><td>${quote(last)}</td>
      <td>${change((last - p.price) * p.qty, '')}</td>
      <td class="muted">${when(Math.max(p.t, startedAt))}</td></tr>`
  }).join('')
}

/** 接口已按成交时间倒序返回最近一百笔，保留启动和补算标记，避免误读为即时成交。 */
function trades(book, name) {
  const rows = book.trades.map(t => {
    const side = t.side === 'buy' ? '<span class="up">买入</span>' : t.side === 'sell' ? '<span class="down">卖出</span>' : '—'
    return `<tr><td>${when(t.t)}</td><td>${name(t.id)}</td>
      <td>${asset(t.symbol)}</td><td>${side}</td>
      <td>${quote(t.price)}</td><td>${amount(t.qty, 6)}</td>
      <td>${amount(t.fee)}</td><td>${change(t.pnl, '')}</td>
      <td>${escape(t.reason ?? '—')}</td><td class="muted">${escape(t.mode ?? '—')}</td></tr>`
  }).join('')
  return `<section class="panel">
    <div class="panel-head"><h2>最近成交</h2><span class="sim-meta muted">累计 ${amount(book.count, 0)} 笔${book.count > book.trades.length ? ' · 显示最近 ' + book.trades.length + ' 笔' : ''}</span></div>
    ${rows ? `<div class="scroll sim-fills"><table class="numeric">
      <thead><tr><th>成交时间</th><th>策略</th><th>币种</th><th>方向</th><th>成交价</th><th>数量</th>
        <th>手续费</th><th>已实现盈亏</th><th>触发原因</th><th>记账方式</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`
    : '<div class="sim-note muted">暂无模拟成交，策略按 4 小时收盘信号评估。</div>'}
  </section>`
}

/** 读取服务端账本快照，不在浏览器撮合。缺少可靠估值时保留无数据状态。 */
function live({ paper: book, markets, paused, offline, report }, trial = false, forward = false) {
  if (!book) return `<section class="panel pad"><h2>${paused || offline ? '模拟已暂停' : '等待账户估值'}</h2>
    <p class="muted">暂时没有与账本同步的行情。四个币种报价齐全后，服务会自动重试。</p></section>`
  const names = forward ? report.lab.list : trial ? report.research?.rows ?? [] : report.rows
  const name = id => escape(names.find(row => row.id === id)?.name ?? id)
  const status = offline ? '离线 · 已暂停' : paused ? '模拟已暂停' : '模拟运行中'
  return `<section class="panel">
    <div class="panel-head"><h2>${forward ? '复选组合 · 独立模拟' : trial ? '上轮组合 · 独立模拟' : '原组合 · 模拟账户'}</h2>
      <div class="sim-meta muted"><span class="pill ${paused || offline ? 'down' : 'up'}">${status}</span>
      ${offline ? '上次估值' : '估值时间'} ${when(book.at)}</div></div>
    <div class="sim-metrics">
      ${metric('组合净值 · USDT', amount(book.net), '本金 ' + amount(book.capital, 0))}
      ${metric('累计盈亏 · USDT', change(book.net - book.capital, ''), '收益率 ' + change(book.ret))}
      ${metric('持仓占比', weight(book), '可用现金 ' + amount(book.cash))}
      ${metric('最大回撤', change(book.dd), '按 4 小时收盘与当前估值')}
    </div>
    ${forward || trial ? `<div class="sim-note muted">从现金开始，未带入回测收益。北京时间每天 08:00 评估双强与动量，${forward ? '唐奇安每 4 小时评估突破，' : ''}每 4 小时检查止损与浮盈保护。不同模拟账户本金不相加。</div>` : ''}
  </section>
  ${book.coins ? coinTable(book.coins,'模拟成交与盈亏','从本账户启动起 · USDT') : ''}
  <section class="panel">
    <div class="panel-head"><h2>策略子账户</h2>
      <div class="sim-meta muted"><span>启动 ${when(book.start)}</span><span>最近信号评估 ${when(Math.max(book.start, book.last))}</span></div></div>
    <div class="scroll"><table class="numeric">
      <thead><tr><th>策略</th><th>净值</th><th>收益率</th><th>可用现金</th><th>仓位</th>
        <th>持仓</th><th>数量</th><th>买入价</th><th>现价</th><th>浮动盈亏</th><th>开仓时间</th></tr></thead>
      <tbody>${book.accounts.map(a => accountRows(a, name(a.id), markets, book.start)).join('')}</tbody>
    </table></div>
    <div class="sim-note muted">仅模拟现货，不发送真实订单。金额以 USDT 计，浮动盈亏未扣手续费。时间均为本地时间。</div>
  </section>
  ${trades(book, name)}`
}

/** 沿用服务端的筛选期顺序，留出期的收益和回撤只能用于检验，不能再拿来选前三。 */
function ranking({ rows, start, split }) {
  const body = rows.map(({ name, score, train, test }, i) => `<tr>
    <td>${i + 1}</td><td><b>${escape(name)}</b> ${i < 3 ? '<span class="pill">入选</span>' : ''}</td>
    <td><b>${amount(score)}</b></td><td>${change(train.ret)}</td><td>${change(train.dd)}</td>
    <td>${change(test.ret)}</td><td>${change(test.dd)}</td><td>${amount(test.sells, 0)}</td>
    <td>${test.sells > 0 ? amount(100 * test.wins / test.sells) + '%' : '—'}</td></tr>`).join('')
  return `<section class="panel">
    <div class="panel-head"><h2>策略排名</h2><span class="sim-meta muted">筛选期 · 550 天 · ${when(start)} 至 ${when(split)}</span></div>
    <div class="scroll"><table class="numeric">
      <thead><tr><th>排名</th><th>策略</th><th>筛选得分 ↓</th><th>筛选期收益</th><th>筛选期最大回撤</th>
        <th>留出期收益</th><th>留出期最大回撤</th><th>留出期平仓数</th><th>平仓胜率</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>
    <div class="sim-note muted">得分 = 筛选期收益率 − 1.5 × 最大回撤绝对值。前三名等额分配本金，留出期不参与排名。胜率只计留出期已平仓交易。</div>
  </section>`
}

/** 曲线为每日累计收益率。表中回撤来自更密的 4 小时收盘净值，不能从日线重算。 */
function backtest(report) {
  const { combined, btc, end, split } = report
  // 用区间起止净值之比，直接相减累计收益率会把前一期的涨跌带进来。
  const blocks = Array.from({ length: 6 }, (_, i) => {
    const d = i * 30
    return 100 * ((100 + combined.series[d + 30]) / (100 + combined.series[d]) - 1)
  })
  const lines = [
    { name: '策略组合', values: combined.series, color: 'var(--accent)' },
    { name: '30% BTC', values: btc.series, color: '#eaa03b', dash: true }
  ]
  const html = `<section class="panel">
    <div class="panel-head"><h2>留出期表现</h2><span class="sim-meta muted">180 天 · ${when(split)} 至 ${when(end)}</span></div>
    <div class="sim-metrics">
      ${metric('组合收益率', change(combined.ret), '期末净值 ' + amount(combined.net) + ' USDT')}
      ${metric('组合最大回撤', change(combined.dd), '每 4 小时收盘计价')}
      ${metric('基准收益率', change(btc.ret), '初始 30% BTC + 70% 现金')}
      ${metric('基准最大回撤', change(btc.dd), '买入后持有至期末')}
    </div>
    <div class="panel-head"><h2>累计收益率</h2><div class="sim-meta">${lines.map(l => `<span>${dot(l.color)}${l.name}</span>`).join('')}</div></div>
    <div id="plot" class="plot sim-plot" role="img" aria-label="留出期每日累计收益率，策略组合与初始持有 30% 比特币的基准对比"></div>
    <div class="panel-head"><h2>每 30 天收益</h2><span class="sim-meta muted">6 段中有 ${blocks.filter(n => n > 0).length} 段盈利</span></div>
    <div class="blocks">${blocks.map((n, i) => `<div><small>${when(split + i * 720 * hour).slice(5,10)} 起</small><b>${change(n)}</b></div>`).join('')}</div>
    <div class="sim-note muted">组合较基准 ${change(combined.ret - btc.ret, ' 个百分点')}。曲线按日采样，已计入手续费和滑点。期末持仓按市价估值，历史表现不保证未来收益。</div>
  </section>
  ${ranking(report)}`
  return { html, chart: { lines, end, interval: 24 * hour } }
}

/** 原盘与独立对照共用初始本金。已用于诊断的两年样本和新取的早期历史分列，不把重叠期加总。 */
function comparison(data) {
  const { report, paper, shadow } = data
  if (!report.comparison) return { html:'<section class="panel pad">等待对照数据</section>', chart:null }
  const labels = ['两年诊断期', '其中末 180 天', '额外一年验证']
  const rows = report.comparison.map(({ start, end, runs }, i) => runs.map((r, j) => `<tr>
    ${j ? '' : `<td rowspan="2">${labels[i]}<br><small>${when(start).slice(0,10)} 至 ${when(end).slice(0,10)}</small></td>`}
    <td>${r.guard ? '<span class="pill positive">保护版</span>' : '原版'}</td><td>${change(r.ret)}</td><td>${change(r.dd)}</td>
    <td>${amount(r.winRate)}%</td><td>${r.wins} / ${r.exits}</td><td>${amount(r.exposure)}%</td><td>${amount(r.fees)}</td></tr>`).join('')).join('')
  const sample = report.comparison[2]
  const lines = sample.runs.map(r => ({ name:r.guard ? '保护版' : '原版', values:r.series, color:r.guard ? 'var(--accent)' : '#eaa03b' }))
  const html = `<section class="panel"><div class="panel-head"><h2>并行模拟</h2><span class="sim-meta muted">${shadow ? '从 ' + when(shadow.fork) + ' 开始对照' : '等待同步报价'}</span></div>
    ${shadow && paper ? `<div class="sim-metrics">
      ${metric('原版净值',amount(paper.net),'收益率 ' + change(paper.ret))}
      ${metric('保护版净值',amount(shadow.net),'收益率 ' + change(shadow.ret))}
      ${metric('保护版净值差 · USDT',change(shadow.net - paper.net,''),'两本账共享起始持仓')}
      ${metric('保护版仓位',weight(shadow),'原版仓位 ' + weight(paper))}</div>` : ''}
    <div class="sim-note muted">保护版只在 BTC 的 4H 收盘价高于 MA120 时开新仓。持仓收盘浮盈达到 2% 后，若收盘回落至入场价的 101% 或以下，下一根开盘退出。跳空仍可能亏损。两本账资金不相加。</div></section>
    <section class="panel"><div class="panel-head"><h2>优化前后对比</h2><small>同一币池 · 相同交易成本</small></div>
    <div class="scroll"><table class="numeric"><thead><tr><th>回测区间</th><th>规则</th><th>净收益率</th><th>最大回撤</th><th>平仓胜率</th><th>盈利 / 平仓</th><th>平均仓位</th><th>手续费</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="sim-note muted">保护版在最近 180 天降低了回撤，也减少了收益。额外一年使用更早的独立历史，结果不代表未来。</div></section>
    <section class="panel"><div class="panel-head"><h2>额外一年验证</h2><div class="sim-meta">${lines.map(l => `<span>${dot(l.color)}${l.name}</span>`).join('')}</div></div><div class="plot sim-plot" id="plot"></div></section>
    ${shadow ? trades({ ...shadow, trades:shadow.trades.filter(t => t.t >= shadow.fork), count:shadow.afterFork }, id => escape(report.rows.find(r => r.id === id)?.name || '—')).replace('最近成交','保护版新增成交') : ''}`
  return { html, chart:{ lines, end:sample.end, interval:24 * hour } }
}

/** 将已用于筛选的区间与独立跨所复核并列。两年曲线来自连续持仓，不能用分年收益拼接。 */
function results({report,trial,trialPaused}) {
  if (!report.research) return { chart:null,html:`<section class="panel pad">${report.research === null ? '历史数据未通过检查，暂时不能生成收益对照。' : '正在计算策略收益…'}</section>` }
  const { runs,rows } = report.research
  const [recent,full,,other] = runs
  const original = report.comparison[0].runs[0]
  const dates = r => when(r.start).slice(0,10) + ' 至 ' + when(r.end).slice(0,10)
  const lines = [
    { name:'上轮组合',values:full.series,color:'var(--accent)' },
    { name:'保护版',values:report.comparison[0].runs[1].series,color:'#71a7ff' },
    { name:'原组合',values:original.series,color:'#eaa03b',dash:true }
  ]
  const strategyTable = list => `<div class="scroll"><table class="numeric">
    <thead><tr><th>策略</th><th>早期一年</th><th>两年内第 1 年</th><th>两年内第 2 年</th><th>近 180 天</th><th>筛选</th></tr></thead>
    <tbody>${list.map(s=>`<tr><td><b>${escape(s.name)}</b></td>${s.returns.map(r=>`<td>${change(r)}</td>`).join('')}
      <td>${s.chosen ? '<span class="pill positive">入选</span>' : '未入选'}</td></tr>`).join('')}</tbody>
  </table></div>`
  const html = `<section class="panel research">
    <div class="panel-head"><h2>上轮组合 · 历史回测</h2><div class="sim-meta muted">Gate 现货 · ${dates(full)}
      <button class="btn" data-view="trial">${trialPaused ? '上轮模拟暂停' : trial ? '查看上轮模拟' : '等待报价'} →</button></div></div>
    <div class="sim-metrics">
      ${metric('两年净收益率',change(full.ret),'原组合 ' + change(original.ret))}
      ${metric('近 180 天净收益率',change(recent.ret),'原组合 ' + change(report.comparison[1].runs[0].ret))}
      ${metric('两年最大回撤',change(full.dd),'平均仓位 ' + amount(full.exposure) + '%')}
      ${metric('两年平仓胜率',amount(full.winRate) + '%',full.exits + ' 次平仓 · ' + full.wins + ' 次盈利')}
    </div>
    <div class="sim-note muted"><b class="warn">跨交易所验证</b>　币安早期两年净收益 ${change(other.ret)}，双倍成本后 ${change(other.stress)}，最大回撤 ${change(other.dd)}。这段历史未参与选策略。所有结果均为模拟。</div>
    <div class="panel-head"><h2>两年累计收益率</h2><div class="sim-meta">${lines.map(l=>`<span>${dot(l.color)}${l.name}</span>`).join('')}</div></div>
    <div id="plot" class="plot sim-plot" role="img" aria-label="两年上轮组合、保护版和原组合累计收益对比"></div>
    <div class="sim-note muted">近两年以每天净值为起点，${full.rolling.count} 个 180 天窗口中有 ${full.rolling.positive} 个盈利，最差 ${change(full.rolling.worst)}。相邻窗口重叠，不能当成独立胜率。</div>
  </section>
  <section class="panel research">
    <div class="panel-head"><h2>分段检验</h2><small>每段独立从 100 万 USDT 现金开始</small></div>
    <div class="scroll"><table class="numeric"><thead><tr><th>区间</th><th>来源</th><th>净收益率</th><th>净盈亏 · USDT</th><th>最大回撤</th><th>平仓胜率</th><th>手续费</th><th>双倍成本收益</th></tr></thead>
    <tbody>${runs.map(r=>`<tr><td><b>${r.label}</b><br><small>${dates(r)}</small></td><td>${r.source}</td><td>${change(r.ret)}</td>
      <td>${change(r.net-1000000,'')}</td><td>${change(r.dd)}</td><td>${amount(r.winRate)}%</td><td>${amount(r.fees)}</td><td>${change(r.stress)}</td></tr>`).join('')}</tbody></table></div>
    <div class="sim-note muted">买卖每侧按 0.10% 手续费和 0.05% 滑点，压力测试将两项同时翻倍重新撮合。按 4H 收盘计算回撤，期末持仓按市价估值，未预扣退出成本。重叠区间不可相加。</div>
  </section>
  <section class="panel research">
    <div class="panel-head"><h2>策略筛选</h2><small>9 选 3 · 等额分配 · 只做现货多头</small></div>
    ${strategyTable(rows.filter(s=>s.chosen))}
    <div class="sim-note muted">以 Gate 早期一年、近两年拆分的两个 365 天和末 180 天净收益均为正作为筛选条件。末 180 天参与了本次选优。所有候选均启用 BTC 趋势过滤和浮盈保护。<br>
      每天北京时间 08:00，20 日和 14 日动量分别持有对应周期上涨、站上 MA120 的币。每日双强仅持有符合条件的 14 日涨幅前两名。三套都依赖动量，可能同时亏损。</div>
    <details><summary>查看其余 ${rows.filter(s=>!s.chosen).length} 套策略</summary>${strategyTable(rows.filter(s=>!s.chosen))}</details>
  </section>`
  return { html,chart:{lines,end:full.end,interval:24*hour} }
}

/** 账本与回测共用净贡献表。空仓仍要展示已实现盈亏，无平仓时不显示胜率。 */
function coinTable(coins,title,note,control = '') {
  const exits = coins.reduce((sum,c)=>sum+c.exits,0)
  const wins = coins.reduce((sum,c)=>sum+c.wins,0)
  const total = coins.reduce((sum,c)=>sum+c.pnl,0)
  return `<section class="panel research"><div class="panel-head"><h2>${title}</h2>${control}</div>
    <div class="scroll"><table><thead><tr><th>币种</th><th>开仓 / 平仓</th><th>胜率</th><th>净盈亏</th><th>已实现</th><th>未平仓净盈亏</th><th>手续费</th></tr></thead>
    <tbody>${coins.map(c=>`<tr><td>${asset(c.symbol)}</td><td>${c.buys} / ${c.exits}</td>
      <td>${c.exits ? amount(100*c.wins/c.exits)+'%' : '—'}</td><td>${change(c.pnl,'')}</td>
      <td>${change(c.realized,'')}</td><td>${change(c.open,'')}</td><td>${amount(c.fees)}</td></tr>`).join('')}</tbody></table></div>
    <div class="sim-note muted">${note}　合计 ${change(total,' USDT')}　${exits ? '平仓胜率 '+amount(100*wins/exits)+'%（'+wins+' / '+exits+'）' : '尚未平仓，暂无胜率'}。已扣成交费用和滑点，持仓按市价估值。</div></section>`
}

/** 复选页把每年清仓的年度检验、连续两年的分币估值和独立复核分开，避免混淆不同口径。 */
function labView({report,forward,forwardPaused},choice) {
  const lab = report.lab
  if (!lab) return '<section class="panel pad">策略评测暂不可用，请检查历史报告。</section>'
  const { list,groups,reviews,yearDetail,sensitivity,finalists,periods } = lab
  const name = id => escape([...list,...groups].find(s=>s.id===id)?.name ?? id)
  const range = p => when(p.start).slice(0,10)+' 至 '+when(p.end).slice(0,10)
  const focus = reviews.find(r=>r.id===choice) ?? reviews.find(r=>r.id==='finalists')
  const percent = v => v == null ? '—' : amount(v)+'%'
  const ret = v => v !== 0 && Math.abs(v) < 0.005 ? (v>0 ? '微盈 <0.005%' : '微亏 <0.005%') : change(v)
  const comparison = rows=>`<div class="scroll"><table><thead><tr><th>策略</th><th>复合年化</th><th>平仓胜率</th><th>盈利年份</th><th>最差一年</th><th>年内最大回撤</th><th>双倍成本年化</th><th>平仓数</th><th>平均仓位</th></tr></thead>
    <tbody>${rows.map(s=>`<tr><td><b>${escape(s.name)}</b></td><td>${ret(s.annual)}</td><td>${percent(s.win)}</td><td>${s.positive} / 5</td>
      <td>${change(s.worst)}</td><td>${change(s.dd)}</td><td>${ret(s.stress)}</td><td>${s.exits}</td><td>${percent(s.exposure)}</td></tr>`).join('')}</tbody></table></div>`
  const selected = finalists.map(id=>list.find(r=>r.id===id))
  const roles = ['盈利年份最多','胜率较高','年化较高']
  const top = selected.map((s,i)=>`<div><div class="panel-head"><b>${escape(s.name)}</b><span class="pill">${roles[i]}</span></div>
    <strong>${change(s.annual)}</strong> <small>复合年化</small>
    <p>胜率 <b>${percent(s.win)}</b>　年内最大回撤 ${change(s.dd)}</p>
    <div class="period-strip">${s.returns.map((v,j)=>`<span title="${range(periods[j])}" class="${v>0?'positive':'negative'}">${v>0?'+':''}${amount(v,1)}%</span>`).join('')}</div>
    <small>${s.positive} / 5 年盈利　·　${s.exits} 笔平仓</small></div>`).join('')
  const toggle = tabs('allocation',['finalists',...finalists,'previous'].map(id=>[id,name(id)]),focus.id,'segment sim-tabs')
  return `<section class="panel research">
    <div class="panel-head"><h2>五段年度回测</h2>
      <button class="btn" data-view="forward">${forwardPaused?'复选盘暂停':forward?'查看复选模拟':'等待估值'} →</button></div>
    <div class="lab-cards">${top}</div>
    <div class="sim-note muted">色块从左到右是五段各 365 天的净收益。每年从现金开始，计入双边费用、滑点和期末清仓成本。复合年化为五段收益的几何平均，最大回撤取五段中最差的年内回撤。</div>
    ${comparison(groups)}
    <details><summary>查看全部 ${list.length} 套策略及筛选条件</summary>
    <div class="sim-note muted">${periods.map((p,i)=>(i<2?'币安 ':'Gate ')+range(p)).join('　')}。五段之间存在空档。年化和双倍成本年化为正、至少四年盈利、平仓至少 100 笔的策略排前，再看盈利年份与最差一年。复选组合分别考虑年度一致性、回撤和收益，三套等额，允许亏损。以下数据已参与筛选。</div>
    ${comparison(list)}</details>
  </section>
  ${coinTable(focus.coins,'近两年 · 分币盈亏',name(focus.id)+' · Gate 现货 · 连续回测 '+when(periods[3].start).slice(0,10)+' 至 '+when(periods[4].end).slice(0,10),toggle)}
  <section class="panel research">
    <div class="panel-head"><h2>币哥双均线 · 规则回测</h2><small>本地量化版 · 4H</small></div>
    ${comparison(sensitivity.map(s=>({...s,name:s.name+' · '+amount(s.width*100,0)+'%'})))}
    <div class="sim-note muted">MA 和 EMA 各用 20、60、120。连续三根密集后收上六线与原密集区，突破单守原下沿。另测离开 MA20 后 20 根内首次触及、收回且多头排列，回踩单守初始止损与当前 MA20 中较高者。按收盘触发，下一根开盘成交。以入场至初始止损的距离为 1R，目标 3R，初始止损距离不超过 5%。<br>
      密集阈值 1%、2%、3% 和上述数字均为本地假设。<a href="https://ethbitbrother.com/" target="_blank" rel="noopener noreferrer">频道学习指南 ↗</a>　<a href="https://www.youtube.com/watch?v=vdCdg4MdwBs" target="_blank" rel="noopener noreferrer">系统教学 ↗</a></div>
    <div class="panel-head"><h2>跨周期检验</h2><small>${range(periods[4])} · Gate</small></div>
    <div class="scroll"><table><thead><tr><th>同一年度</th><th>净收益率</th><th>最大回撤</th><th>平仓胜率</th><th>平仓数</th></tr></thead>
      <tbody>${yearDetail.map(r=>`<tr><td>${escape(r.name)}</td><td>${ret(r.ret)}</td><td>${change(r.dd)}</td><td>${percent(r.win)}</td><td>${r.exits}</td></tr>`).join('')}</tbody></table></div>
    <div class="sim-note muted">双均线使用 1% 密集阈值。跨周期版要求最近已收盘的 4H 六线多头、价格在上方，随后用 1H 突破或回踩信号。只有一年小时级样本，未参与五段排名。六线双强单独检验趋势过滤，不要求密集突破。</div>
  </section>
  <section class="panel research">
    <div class="panel-head"><h2>额外年度复核</h2><small>${range(lab.audit)} · 币安</small></div>
    <div class="scroll"><table><thead><tr><th>系统</th><th>净收益率</th><th>最大回撤</th><th>双倍成本收益</th></tr></thead>
    <tbody>${reviews.map(r=>`<tr><td>${name(r.id)}</td><td>${change(r.check)}</td><td>${change(r.checkDD)}</td><td>${change(r.checkStress)}</td></tr>`).join('')}</tbody></table></div>
    <div class="sim-note muted">先冻结名单，再取这段更早的数据。收益很高，行情环境特殊，不能外推。六个时段的交易所 K 线提前结束，仍等下一时段开盘才模拟成交。</div>
  </section>`
}

/** 根据行情接口快照和当前页签生成页面及图表配置，模拟账户只读服务端估值。 */
export function simulation(data, view, allocation, study) {
  const header = `<div class="page-head"><h1>模拟交易 ${info('rules')}</h1>
    ${tabs('view', [['spot','现货筛选'],['lab','策略评测'],['forward','复选模拟'],['trial','上轮模拟'],['live','原模拟盘'],['research','上轮回测'],['test','原版回测'],['guard','保护对照'],['swing','多空存档']], view, 'segment sim-tabs')}</div>`
  if (view === 'swing' || view === 'spot') return {html:header+study.html,chart:study.chart}
  if (view === 'lab') return { html:header + labView(data,allocation),chart:null }
  if (view === 'forward') return { html:header + live({ ...data,paper:data.forward,paused:data.forwardPaused },false,true),chart:null }
  const { html, chart } = view === 'research' ? results(data) : view === 'trial'
    ? { html:live({ ...data,paper:data.trial,paused:data.trialPaused },true),chart:null }
    : view === 'guard' ? comparison(data) : view === 'test' ? backtest(data.report) : { html:live(data),chart:null }
  return { html: header + html, chart }
}

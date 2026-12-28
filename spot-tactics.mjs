// 以下是经典思路的本地实验规则，周期、阈值和持有期限均由本看板设定。
// x、y 分别为最近两根已收盘日线的特征，age 是持仓天数。只发出多头入场和离场信号。
// 调用方至少预热 105 根，最长只用 100 日均线。成交量相关指标统一按成交额计算。
export const tactics = [
  {
    id: 'smaride', name: '长短均线', group: '趋势跟随',
    rule: 'MA20 高于 MA100 时买入，降至 MA100 或以下卖出。',
    enter: x => x.ma20 > x.ma100,
    exit: x => x.ma20 <= x.ma100
  },
  {
    id: 'emadip', name: '回踩短均线', group: '趋势跟随',
    rule: 'EMA20 高于 EMA50，昨收在 EMA20 上方，今日触及 EMA20 并收于其上时买入。收盘跌破 EMA50 卖出。',
    enter: (x, y) => x.ema20 > x.ema50 && y.c > y.ema20 && x.l <= x.ema20 && x.c > x.ema20,
    exit: x => x.c < x.ema50
  },
  {
    id: 'macdlift', name: 'MACD 金叉', group: '趋势跟随',
    rule: 'DIF 上穿信号线且 DIF 大于零时买入，DIF 回落至信号线或以下卖出。',
    enter: (x, y) => y.macd <= y.signal && x.macd > x.signal && x.macd > 0,
    exit: x => x.macd <= x.signal
  },
  {
    id: 'dmitrend', name: '方向指数', group: '趋势跟随',
    rule: 'ADX14 ≥ 25 且正向 DI 高于负向 DI 时买入，ADX14 < 20 或正向 DI 不再占优时卖出。',
    enter: x => x.adx14 >= 25 && x.plusDI > x.minusDI,
    exit: x => x.adx14 < 20 || x.plusDI <= x.minusDI
  },
  {
    id: 'cleanmove', name: '上涨效率', group: '趋势跟随',
    rule: '20 日净涨额占逐日涨跌绝对值之和至少 35%，且收盘高于 MA50 时买入。净涨额不再为正或收盘跌破 MA50 卖出。',
    enter: x => x.eff20 >= 0.35 && x.c > x.ma50,
    exit: x => x.eff20 <= 0 || x.c < x.ma50
  },
  {
    id: 'tworise', name: '双周期上涨', group: '趋势跟随',
    rule: '30 日和 90 日涨幅均为正时买入，任一涨幅降至零或以下卖出。',
    enter: x => x.ret30 > 0 && x.ret90 > 0,
    exit: x => x.ret30 <= 0 || x.ret90 <= 0
  },
  {
    id: 'dontrail', name: '唐奇安通道', group: '趋势跟随',
    rule: '收盘高于此前 55 日最高价时买入，收盘低于此前 20 日最低价时卖出。',
    enter: x => x.c > x.high55,
    exit: x => x.c < x.low20
  },
  {
    id: 'rsifast', name: '顺势超跌', group: '均值回归',
    rule: '收盘高于 MA100 且 RSI2 < 10 时买入，RSI2 ≥ 70 或持满 5 天卖出。',
    enter: x => x.c > x.ma100 && x.rsi2 < 10,
    exit: (x, y, age) => x.rsi2 >= 70 || age >= 5
  },
  {
    id: 'bandback', name: '布林带回归', group: '均值回归',
    rule: '昨收低于布林下轨，今收回到下轨与中轨之间时买入。收盘达到中轨或持满 7 天卖出。',
    enter: (x, y) => y.c < y.bbLower && x.c > x.bbLower && x.c < x.ma20,
    exit: (x, y, age) => x.c >= x.ma20 || age >= 7
  },
  {
    id: 'rsiturn', name: 'RSI 回升', group: '均值回归',
    rule: 'RSI14 上穿 30 且低于 55 时买入，升至 55 或持满 10 天卖出。',
    enter: (x, y) => y.rsi14 <= 30 && x.rsi14 > 30 && x.rsi14 < 55,
    exit: (x, y, age) => x.rsi14 >= 55 || age >= 10
  },
  {
    id: 'cciturn', name: 'CCI 修复', group: '均值回归',
    rule: 'CCI20 上穿 −100 且仍低于零时买入，回到零或以上或持满 7 天卖出。',
    enter: (x, y) => y.cci20 <= -100 && x.cci20 > -100 && x.cci20 < 0,
    exit: (x, y, age) => x.cci20 >= 0 || age >= 7
  },
  {
    id: 'beartrap', name: '跌破后收回', group: '均值回归',
    rule: '盘中跌破此前 20 日低点，收阳并收复该低点但仍低于 MA20 时买入。收盘达到 MA20 或持满 7 天卖出。',
    enter: x => x.l < x.low20 && x.c > x.low20 && x.c > x.o && x.c < x.ma20,
    exit: (x, y, age) => x.c >= x.ma20 || age >= 7
  },
  {
    id: 'snapback', name: '急跌反弹', group: '均值回归',
    rule: '截至昨日的 3 日跌幅至少 10%，今收突破昨日最高价时买入。收盘跌破此前 10 日低点或持满 5 天卖出。',
    // 把收益率换回价格比，避免 90 / 100 减一后的浮点尾差漏掉恰好跌 10% 的情况。
    enter: (x, y) => 1 + y.ret3 <= 0.90 && x.c > y.h,
    exit: (x, y, age) => x.c < x.low10 || age >= 5
  },
  {
    id: 'engulf', name: '阳包阴反转', group: '均值回归',
    rule: '昨日 7 日涨幅为负且收阴，今日阳线实体覆盖昨日实体且 K14 < 80 时买入。K14 ≥ 80 或持满 7 天卖出。',
    enter: (x, y) => y.ret7 < 0 && y.c < y.o && x.o <= y.c && x.c >= y.o && x.k14 < 80,
    exit: (x, y, age) => x.k14 >= 80 || age >= 7
  },
  {
    id: 'cashbreak', name: '放量新高', group: '量价突破',
    rule: '收盘突破此前 20 日高点，成交额超过此前 20 日均值的 1.5 倍且该均值非零时买入。收盘跌破此前 10 日低点卖出。',
    enter: (x, y) => x.c > x.high20 && y.v20 > 0 && x.volume > 1.5 * y.v20,
    exit: x => x.c < x.low10
  },
  {
    id: 'obvpush', name: 'OBV 上穿', group: '量价突破',
    rule: 'OBV 上穿自身 20 日均线且收盘高于 MA50 时买入，OBV 回到其均线或以下卖出。',
    enter: (x, y) => y.obv <= y.obv20 && x.obv > x.obv20 && x.c > x.ma50,
    exit: x => x.obv <= x.obv20
  },
  {
    id: 'flowtrend', name: '资金流确认', group: '量价突破',
    rule: 'CMF20 > 0.1 且收盘高于 MA20 时买入，CMF20 ≤ 0 或收盘跌破 MA20 卖出。',
    // 连续 20 日无成交时 CMF 为空。此时不能让隐式类型转换触发零轴信号。
    enter: x => x.cmf20 != null && x.cmf20 > 0.1 && x.c > x.ma20,
    exit: x => (x.cmf20 != null && x.cmf20 <= 0) || x.c < x.ma20
  },
  {
    id: 'squeeze', name: '布林带扩张', group: '量价突破',
    rule: '昨日布林带宽不超过 12%，今日带宽扩大且收盘高于上轨时买入。收盘跌破中轨卖出。',
    enter: (x, y) => y.width <= 0.12 && x.width > y.width && x.c > x.bbUpper,
    exit: x => x.c < x.ma20
  },
  {
    id: 'atrjump', name: '波幅突破', group: '量价突破',
    rule: '昨日 ATR14 非零，收盘较昨收上涨超过昨日 ATR14 的 1.5 倍且高于 EMA10 时买入。收盘跌破 EMA10 卖出。',
    enter: (x, y) => y.atr14 > 0 && x.c > y.c + 1.5 * y.atr14 && x.c > x.ema10,
    exit: x => x.c < x.ema10
  },
  {
    id: 'outside', name: '放量外包日', group: '量价突破',
    rule: '最低价跌破昨日低点，收阳并收于昨日高点之上，成交额大于昨日时买入。收盘跌破此前 10 日低点或持满 10 天卖出。',
    enter: (x, y) => x.l < y.l && x.c > x.o && x.c > y.h && x.volume > y.volume,
    exit: (x, y, age) => x.c < x.low10 || age >= 10
  },
  {
    id: 'recheck', name: '缩量回踩', group: '量价突破',
    rule: '昨收突破此前 20 日高点，今日成交额减少，盘中触及该高点且收于该高点和 MA20 上方时买入。收盘跌破 MA20 或持满 20 天卖出。',
    // 回踩的是昨天突破的旧上沿，今天的通道已经纳入昨日新高。
    enter: (x, y) => y.c > y.high20 && x.volume < y.volume && x.l <= y.high20 && x.c > y.high20 && x.c > x.ma20,
    exit: (x, y, age) => x.c < x.ma20 || age >= 20
  }
]

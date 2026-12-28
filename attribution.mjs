import { universe } from './assets.mjs'

/**
 * 将所有子账户的完整成交和期末持仓按币种合并，返回与 universe 同序的净盈亏明细。
 * 只对持仓使用 bar 的收盘价。成交缺失或行情无效时停止计算，避免把缺价当作亏损。
 */
export function attribution(trades, accounts, bar) {
  const totals = new Map(universe.map(symbol => [symbol, {
    buys: 0, exits: 0, wins: 0, realized: 0, fees: 0, flow: 0, bought: 0, sold: 0, held: 0
  }]))

  for (const { symbol, side, qty, price, fee, pnl } of trades) {
    const row = totals.get(symbol)
    if (!row || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0 ||
        !Number.isFinite(fee) || fee < 0) throw new RangeError('成交明细无效')
    // 滑点已包含在成交价中，费用直接取原始记录，兼容标准及压力回测。
    row.fees += fee
    if (side === 'buy') {
      row.buys++
      row.bought += qty
      row.flow -= price * qty + fee
    } else if (side === 'sell' && Number.isFinite(pnl)) {
      row.exits++
      if (pnl > 0) row.wins++
      row.realized += pnl
      row.sold += qty
      row.flow += price * qty - fee
    } else {
      throw new RangeError('成交方向或平仓盈亏无效')
    }
  }

  for (const account of accounts) {
    for (const [symbol, { qty }] of Object.entries(account.positions)) {
      const row = totals.get(symbol)
      if (!row || !Number.isFinite(qty) || qty <= 0) throw new RangeError('持仓明细无效')
      row.held += qty
    }
  }

  return universe.map(symbol => {
    const { buys, exits, wins, realized, fees, flow, bought, sold, held } = totals.get(symbol)
    // 同币可能由多个策略持有，分批累加后的数量容许浮点尾差。
    if (Math.abs(bought - sold - held) > bought * 1e-10) throw new RangeError(symbol + ' 成交与持仓不符')
    const close = held ? bar?.[symbol]?.[3] : 0
    if (held && (!Number.isFinite(close) || close <= 0)) throw new RangeError(symbol + ' 缺少有效收盘价')
    // 卖出盈亏已经扣完双边费用，净现金流去掉该部分后只剩未平仓的买入成本和买入费。
    const open = held ? held * close + flow - realized : 0
    return { symbol, buys, exits, wins, realized, open, fees, pnl: realized + open }
  })
}

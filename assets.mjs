// 交易对一律取 Gate 的 USDT 现货，美股代币保留 xStocks 后缀，避免和股票价格混用。
export const assets = [
  ['BTC', 'Bitcoin', '主流币', '#ffb64c'],
  ['ETH', 'Ethereum', '主流币', '#779aff'],
  ['SOL', 'Solana', '公链', '#b383ff'],
  ['ZEC', 'Zcash', '隐私', '#f1d863'],
  ['HYPE', 'Hyperliquid', '永续 DEX', '#20e4be'],
  ['LIT', 'Lighter', '永续 DEX', '#ff749d'],
  ['XRP', 'XRP', '主流币', '#56c7ff'],
  ['BNB', 'BNB', '主流币', '#f5cc40'],
  ['SUI', 'Sui', '公链', '#4adff7'],
  ['PUMP', 'Pump.fun', 'Meme', '#82e781'],
  ['LINK', 'Chainlink', '基础设施', '#4d88ff'],
  ['UNI', 'Uniswap', 'DeFi', '#fa58bc'],
  ['AAVE', 'Aave', 'DeFi', '#c08aff'],
  ['ONDO', 'Ondo Finance', 'RWA', '#ced7ff'],
  ['ARB', 'Arbitrum', '公链', '#589bff'],
  ['ALGO', 'Algorand', '公链', '#8de3d0'],
  ['MON', 'Monad', '公链', '#9977ff'],
  ['AERO', 'Aero', 'DeFi', '#ff7e64'],
  ['ZRO', 'LayerZero', '基础设施', '#b8c4ca'],
  ['DOGE', 'Dogecoin', 'Meme', '#e3c77e'],
  ['TAO', 'Bittensor', 'AI', '#eaedf7'],
  ['ENA', 'Ethena', 'DeFi', '#ef995d'],
  ['MSTRX', 'Strategy xStock', '美股代币', '#ff945d'],
  ['NVDAX', 'NVIDIA xStock', '美股代币', '#9ad65b']
].map(([symbol, name, group, color]) => ({ symbol, name, group, color }))

export const hour = 3600000
export const universe = ['BTC', 'ETH', 'SOL', 'BNB']

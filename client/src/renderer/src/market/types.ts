/** Binance product line used by screener / charts / watchlist. */
export type MarketKind = 'spot' | 'usdm' | 'coinm'

export const MARKET_LABEL: Record<MarketKind, string> = {
  spot: '现货',
  usdm: 'U本位',
  coinm: '币本位'
}

export type WatchlistItem = {
  symbol: string
  market: MarketKind
}

export function watchlistKey(item: Pick<WatchlistItem, 'symbol' | 'market'>): string {
  return `${item.market}:${item.symbol.toUpperCase()}`
}

export function normalizeMarket(raw: unknown): MarketKind {
  if (raw === 'usdm' || raw === 'coinm' || raw === 'spot') return raw
  return 'spot'
}

/** Migrate legacy plain-string watchlist entries → spot. */
export function normalizeWatchlistItem(raw: unknown): WatchlistItem | null {
  if (typeof raw === 'string') {
    const symbol = raw.trim().toUpperCase()
    return symbol ? { symbol, market: 'spot' } : null
  }
  if (!raw || typeof raw !== 'object') return null
  const o = raw as { symbol?: unknown; market?: unknown }
  if (typeof o.symbol !== 'string') return null
  const symbol = o.symbol.trim().toUpperCase()
  if (!symbol) return null
  return { symbol, market: normalizeMarket(o.market) }
}

export function binanceAdapterEndpoints(market: MarketKind): {
  restBase: string
  wsBase: string
} {
  if (market === 'usdm') {
    return {
      restBase: 'https://fapi.binance.com/fapi/v1',
      wsBase: 'wss://fstream.binance.com/ws'
    }
  }
  if (market === 'coinm') {
    return {
      restBase: 'https://dapi.binance.com/dapi/v1',
      wsBase: 'wss://dstream.binance.com/ws'
    }
  }
  return {
    restBase: 'https://api.binance.com/api/v3',
    wsBase: 'wss://stream.binance.com:9443/ws'
  }
}

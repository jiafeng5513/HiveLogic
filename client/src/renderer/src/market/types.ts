/** Multi-exchange instrument identity (screener / charts / watchlist). */

export type ExchangeId = 'binance' | 'okx'

/** Cross-exchange product bucket shown in the screener. */
export type ProductKind = 'spot' | 'usdm' | 'coinm'

export const EXCHANGE_LABEL: Record<ExchangeId, string> = {
  binance: 'Binance',
  okx: 'OKX'
}

export const PRODUCT_LABEL: Record<ProductKind, string> = {
  spot: '现货',
  usdm: 'U本位',
  coinm: '币本位'
}

/** @deprecated Use ProductKind — kept for local.json migration. */
export type MarketKind = ProductKind

export const MARKET_LABEL = PRODUCT_LABEL

export type InstrumentRef = {
  exchange: ExchangeId
  product: ProductKind
  symbol: string
}

/** Watchlist may cache TradFi flag for dock labels when universe is unloaded. */
export type WatchlistItem = InstrumentRef & { isTradFi?: boolean }

export function instrumentKey(item: Pick<InstrumentRef, 'exchange' | 'product' | 'symbol'>): string {
  return `${item.exchange}:${item.product}:${item.symbol.toUpperCase()}`
}

/** @deprecated Prefer instrumentKey. */
export function watchlistKey(item: Pick<WatchlistItem, 'symbol' | 'product' | 'exchange'> | {
  symbol: string
  market?: ProductKind
  exchange?: ExchangeId
  product?: ProductKind
}): string {
  const exchange = normalizeExchange(
    'exchange' in item ? item.exchange : undefined
  )
  const product = normalizeProduct(
    ('product' in item ? item.product : undefined) ??
      ('market' in item ? item.market : undefined)
  )
  return instrumentKey({
    exchange,
    product,
    symbol: item.symbol
  })
}

export function normalizeExchange(raw: unknown): ExchangeId {
  if (raw === 'okx' || raw === 'binance') return raw
  return 'binance'
}

export function normalizeProduct(raw: unknown): ProductKind {
  if (raw === 'usdm' || raw === 'coinm' || raw === 'spot') return raw
  return 'spot'
}

/** @deprecated Prefer normalizeProduct. */
export function normalizeMarket(raw: unknown): ProductKind {
  return normalizeProduct(raw)
}

/** Migrate legacy plain string / `{symbol,market}` → InstrumentRef. */
export function normalizeWatchlistItem(raw: unknown): WatchlistItem | null {
  if (typeof raw === 'string') {
    const symbol = raw.trim().toUpperCase()
    return symbol ? { exchange: 'binance', product: 'spot', symbol } : null
  }
  if (!raw || typeof raw !== 'object') return null
  const o = raw as {
    symbol?: unknown
    market?: unknown
    product?: unknown
    exchange?: unknown
    isTradFi?: unknown
  }
  if (typeof o.symbol !== 'string') return null
  const symbol = o.symbol.trim().toUpperCase()
  if (!symbol) return null
  const item: WatchlistItem = {
    exchange: normalizeExchange(o.exchange),
    product: normalizeProduct(o.product ?? o.market),
    symbol
  }
  if (o.isTradFi === true) item.isTradFi = true
  return item
}

export function binanceAdapterEndpoints(product: ProductKind): {
  restBase: string
  wsBase: string
} {
  if (product === 'usdm') {
    return {
      restBase: 'https://fapi.binance.com/fapi/v1',
      wsBase: 'wss://fstream.binance.com/ws'
    }
  }
  if (product === 'coinm') {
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

export { OKX_REST } from '../../../shared/okxCandles'
export const OKX_WS = 'wss://ws.okx.com:8443/ws/v5/public'

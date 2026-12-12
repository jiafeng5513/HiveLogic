import type { ExchangeId, ProductKind } from './types'

export type MarketSymbolRow = {
  exchange: ExchangeId
  product: ProductKind
  symbol: string
  baseAsset: string
  quoteAsset: string
  status: string
  /** Futures: PERPETUAL / TRADIFI_PERPETUAL / linear / inverse / … */
  contractType: string | null
  /** Non-crypto underlyings (stocks, FX, commodities, …). */
  isTradFi: boolean
  /** Binance underlyingType / OKX instCategory label hint. */
  underlyingType: string | null
  lastPrice: number | null
  priceChangePercent: number | null
  quoteVolume: number | null
}

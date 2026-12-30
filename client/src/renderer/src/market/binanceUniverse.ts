/** Binance public REST: spot + USDT-M + COIN-M universe with 24h tickers. */

import { binanceAdapterEndpoints, ensureBinanceSpotEndpoints, type ProductKind } from './types'
import type { MarketSymbolRow } from './universeTypes'

type ExchangeInfoSymbol = {
  symbol: string
  status?: string
  contractStatus?: string
  baseAsset: string
  quoteAsset: string
  contractType?: string
  underlyingType?: string
  pair?: string
}

function isTrading(s: ExchangeInfoSymbol): boolean {
  return s.status === 'TRADING' || s.contractStatus === 'TRADING'
}

type Ticker24h = {
  symbol: string
  lastPrice: string
  priceChangePercent: string
  quoteVolume: string
}

function num(v: string | undefined): number | null {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`)
  return (await res.json()) as T
}

async function fetchBinanceSlice(product: ProductKind): Promise<MarketSymbolRow[]> {
  if (product === 'spot') await ensureBinanceSpotEndpoints()
  const { restBase } = binanceAdapterEndpoints(product)
  const [info, tickers] = await Promise.all([
    fetchJson<{ symbols: ExchangeInfoSymbol[] }>(`${restBase}/exchangeInfo`),
    fetchJson<Ticker24h[]>(`${restBase}/ticker/24hr`)
  ])

  const tickerMap = new Map<string, Ticker24h>()
  for (const t of tickers) {
    if (t?.symbol) tickerMap.set(t.symbol, t)
  }

  const rows: MarketSymbolRow[] = []
  for (const s of info.symbols ?? []) {
    if (!s?.symbol || !isTrading(s)) continue
    const t = tickerMap.get(s.symbol)
    const contractType = typeof s.contractType === 'string' ? s.contractType : null
    const isTradFi = contractType === 'TRADIFI_PERPETUAL'
    rows.push({
      exchange: 'binance',
      product,
      symbol: s.symbol,
      baseAsset: s.baseAsset || s.pair || '',
      quoteAsset: s.quoteAsset || '',
      status: s.status === 'TRADING' ? s.status : s.contractStatus || 'TRADING',
      contractType,
      isTradFi,
      underlyingType:
        typeof s.underlyingType === 'string' && s.underlyingType ? s.underlyingType : null,
      lastPrice: t ? num(t.lastPrice) : null,
      priceChangePercent: t ? num(t.priceChangePercent) : null,
      quoteVolume: t ? num(t.quoteVolume) : null
    })
  }
  return rows
}

export async function fetchBinanceUniverse(): Promise<MarketSymbolRow[]> {
  const settled = await Promise.allSettled([
    fetchBinanceSlice('spot'),
    fetchBinanceSlice('usdm'),
    fetchBinanceSlice('coinm')
  ])
  const rows: MarketSymbolRow[] = []
  const errors: string[] = []
  for (const r of settled) {
    if (r.status === 'fulfilled') rows.push(...r.value)
    else errors.push(r.reason instanceof Error ? r.reason.message : String(r.reason))
  }
  if (!rows.length && errors.length) {
    throw new Error(`Binance: ${errors.join('；')}`)
  }
  return rows
}

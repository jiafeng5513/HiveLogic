/** Binance public REST: spot + USDT-M + COIN-M universe with 24h tickers. */

import { binanceAdapterEndpoints, type MarketKind } from './types'

export type MarketSymbolRow = {
  symbol: string
  baseAsset: string
  quoteAsset: string
  status: string
  market: MarketKind
  /** Futures only: PERPETUAL / CURRENT_QUARTER / … */
  contractType: string | null
  lastPrice: number | null
  priceChangePercent: number | null
  quoteVolume: number | null
}

type ExchangeInfoSymbol = {
  symbol: string
  /** Spot / USDM use `status`; COIN-M uses `contractStatus` (status often empty). */
  status?: string
  contractStatus?: string
  baseAsset: string
  quoteAsset: string
  contractType?: string
  /** COIN-M uses pair sometimes; keep optional. */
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

const CACHE_TTL_MS = 60_000

type CacheEntry = {
  rows: MarketSymbolRow[]
  fetchedAt: number
}

let cache: CacheEntry | null = null
let inflight: Promise<MarketSymbolRow[]> | null = null

function num(v: string | undefined): number | null {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(`${url} → HTTP ${res.status}`)
  }
  return (await res.json()) as T
}

async function fetchMarketSlice(market: MarketKind): Promise<MarketSymbolRow[]> {
  const { restBase } = binanceAdapterEndpoints(market)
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
    rows.push({
      symbol: s.symbol,
      baseAsset: s.baseAsset || s.pair || '',
      quoteAsset: s.quoteAsset || '',
      status: s.status === 'TRADING' ? s.status : s.contractStatus || 'TRADING',
      market,
      contractType: typeof s.contractType === 'string' ? s.contractType : null,
      lastPrice: t ? num(t.lastPrice) : null,
      priceChangePercent: t ? num(t.priceChangePercent) : null,
      quoteVolume: t ? num(t.quoteVolume) : null
    })
  }
  return rows
}

export async function fetchMarketUniverse(options?: {
  force?: boolean
}): Promise<MarketSymbolRow[]> {
  const force = options?.force === true
  if (!force && cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.rows
  }
  if (!force && inflight) return inflight

  inflight = (async () => {
    const settled = await Promise.allSettled([
      fetchMarketSlice('spot'),
      fetchMarketSlice('usdm'),
      fetchMarketSlice('coinm')
    ])

    const rows: MarketSymbolRow[] = []
    const errors: string[] = []
    for (const r of settled) {
      if (r.status === 'fulfilled') rows.push(...r.value)
      else errors.push(r.reason instanceof Error ? r.reason.message : String(r.reason))
    }

    if (!rows.length) {
      throw new Error(errors.join('；') || '无法拉取标的列表')
    }

    rows.sort((a, b) => {
      const m = a.market.localeCompare(b.market)
      if (m !== 0) return m
      return a.symbol.localeCompare(b.symbol)
    })
    cache = { rows, fetchedAt: Date.now() }
    return rows
  })()

  try {
    return await inflight
  } finally {
    inflight = null
  }
}

export function getCachedMarketUniverse(): MarketSymbolRow[] | null {
  return cache?.rows ?? null
}

export function getMarketUniverseFetchedAt(): number | null {
  return cache?.fetchedAt ?? null
}

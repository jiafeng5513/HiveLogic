/** Aggregated multi-exchange tradable universe. */

import { fetchBinanceUniverse } from './binanceUniverse'
import { fetchOkxUniverse } from './okxUniverse'
import type { MarketSymbolRow } from './universeTypes'

export type { MarketSymbolRow } from './universeTypes'

const CACHE_TTL_MS = 60_000

type CacheEntry = {
  rows: MarketSymbolRow[]
  fetchedAt: number
}

let cache: CacheEntry | null = null
let inflight: Promise<MarketSymbolRow[]> | null = null

export async function fetchMarketUniverse(options?: {
  force?: boolean
}): Promise<MarketSymbolRow[]> {
  const force = options?.force === true
  if (!force && cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.rows
  }
  if (!force && inflight) return inflight

  inflight = (async () => {
    const settled = await Promise.allSettled([fetchBinanceUniverse(), fetchOkxUniverse()])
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
      const e = a.exchange.localeCompare(b.exchange)
      if (e !== 0) return e
      const p = a.product.localeCompare(b.product)
      if (p !== 0) return p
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

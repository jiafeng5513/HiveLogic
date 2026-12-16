export type CachedSeries = {
  scriptId: string
  scriptPath: string
  symbol: string
  timeframe: string
  barTimes: number[]
  series: Record<string, Array<number | null>>
  /** Envelope palette (string colours indexed by paletteBy series). */
  palette?: string[]
  /** Envelope drawings snapshot (time+value); bridge maps to bar indices. */
  drawings?: unknown[]
  meta: Record<string, unknown>
  updatedAt: number
}

type CacheStore = {
  byKey: Map<string, CachedSeries>
  latestByScript: Map<string, CachedSeries>
}

/** Survive Vite HMR / duplicate-module copies so bridge calculate always sees orchestrator writes. */
function store(): CacheStore {
  const g = globalThis as typeof globalThis & { __hivelogicSeriesCache?: CacheStore }
  if (!g.__hivelogicSeriesCache) {
    g.__hivelogicSeriesCache = {
      byKey: new Map(),
      latestByScript: new Map()
    }
  }
  return g.__hivelogicSeriesCache
}

export function normalizeTimeframe(timeframe: string): string {
  return String(timeframe || '')
    .trim()
    .toLowerCase()
}

/** Binance / TC use ms; tolerate accidental seconds. */
export function normalizeBarTime(time: number): number {
  return time > 0 && time < 1e11 ? Math.round(time * 1000) : time
}

export function cacheKey(scriptId: string, symbol: string, timeframe: string): string {
  return `${scriptId}::${symbol}::${normalizeTimeframe(timeframe)}`
}

export function setSeriesCache(entry: CachedSeries): void {
  const normalized: CachedSeries = {
    ...entry,
    timeframe: normalizeTimeframe(entry.timeframe),
    barTimes: entry.barTimes.map(normalizeBarTime)
  }
  const s = store()
  s.byKey.set(cacheKey(normalized.scriptId, normalized.symbol, normalized.timeframe), normalized)
  s.latestByScript.set(normalized.scriptId, normalized)
}

export function getSeriesCache(
  scriptId: string,
  symbol?: string,
  timeframe?: string
): CachedSeries | undefined {
  const s = store()
  if (symbol != null && timeframe != null) {
    const exact = s.byKey.get(cacheKey(scriptId, symbol, timeframe))
    if (exact) return exact
  }
  const latest = s.latestByScript.get(scriptId)
  if (!latest) return undefined
  if (symbol && latest.symbol !== symbol) {
    // Still return latest for P1 — better a line than nothing when symbol strings differ.
    return latest
  }
  return latest
}

export function clearSeriesCache(): void {
  const s = store()
  s.byKey.clear()
  s.latestByScript.clear()
}

/**
 * Map cached Python series onto the bars TradeCanvas passes into calculate.
 * Prefer time keys; if that misses, fall back to index alignment so a line still draws.
 */
export function alignSeriesToTimes(
  barTimes: readonly number[],
  cached: CachedSeries | undefined,
  plotKey: string
): Array<number | null | undefined> {
  const n = barTimes.length
  if (!cached) return Array.from({ length: n }, () => null)
  const values = cached.series[plotKey] ?? []
  if (!values.length) return Array.from({ length: n }, () => null)

  // Fast path: same length → index align (pan/zoom / same snapshot).
  if (values.length === n) {
    return values.map((v) => (typeof v === 'number' ? v : v ?? null))
  }

  const byTime = new Map<number, number | null>()
  const cachedTimes = cached.barTimes
  for (let i = 0; i < cachedTimes.length; i++) {
    byTime.set(normalizeBarTime(cachedTimes[i]), typeof values[i] === 'number' ? values[i] : null)
  }

  let hits = 0
  const aligned = barTimes.map((t) => {
    const v = byTime.get(normalizeBarTime(t))
    if (v != null) hits += 1
    return v === undefined ? null : v
  })

  // Time keys missed (different series snapshot) → index pad/truncate so the line is visible.
  if (hits < Math.max(1, Math.floor(n * 0.1))) {
    return Array.from({ length: n }, (_, i) => {
      const v = values[i]
      return typeof v === 'number' ? v : v ?? null
    })
  }
  return aligned
}

export type CachedSeries = {
  overrides?: Record<string, unknown>
  scriptId: string
  scriptPath: string
  symbol: string
  timeframe: string
  barTimes: number[]
  bars?: readonly { time: number; open: number; high: number; low: number; close: number; volume: number }[]
  series: Record<string, Array<number | null>>
  /** Envelope palette (string colours indexed by paletteBy series). */
  palette?: string[]
  /** Envelope drawings snapshot (time+value); bridge maps to bar indices. */
  drawings?: unknown[]
  meta: Record<string, unknown>
  updatedAt: number
}

// Incremental state belongs to a specific chart, script, market and parameter set.
let cache = new WeakMap<object, Map<string, { identity: string; data: CachedSeries }>>()

export function normalizeTimeframe(timeframe: string): string {
  return String(timeframe || '')
    .trim()
    .toLowerCase()
}

/** Binance / TC use ms; tolerate accidental seconds. */
export function normalizeBarTime(time: number): number {
  return time > 0 && time < 1e11 ? Math.round(time * 1000) : time
}

export function setSeriesCache(chart: object, identity: string, entry: CachedSeries): void {
  let scripts = cache.get(chart)
  if (!scripts) {
    scripts = new Map()
    cache.set(chart, scripts)
  }
  scripts.set(entry.scriptPath, { identity, data: entry })
}

export function getSeriesCache(chart: object, path: string, identity: string): CachedSeries | undefined {
  const entry = cache.get(chart)?.get(path)
  return entry?.identity === identity ? entry.data : undefined
}

export function clearSeriesCache(): void {
  cache = new WeakMap()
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

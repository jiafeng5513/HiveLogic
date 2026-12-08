export type CachedSeries = {
  scriptId: string
  scriptPath: string
  symbol: string
  timeframe: string
  barTimes: number[]
  series: Record<string, Array<number | null>>
  meta: Record<string, unknown>
  updatedAt: number
}

const cache = new Map<string, CachedSeries>()

export function cacheKey(scriptId: string, symbol: string, timeframe: string): string {
  return `${scriptId}::${symbol}::${timeframe}`
}

export function setSeriesCache(entry: CachedSeries): void {
  cache.set(cacheKey(entry.scriptId, entry.symbol, entry.timeframe), entry)
}

export function getSeriesCache(
  scriptId: string,
  symbol: string,
  timeframe: string
): CachedSeries | undefined {
  return cache.get(cacheKey(scriptId, symbol, timeframe))
}

export function clearSeriesCache(): void {
  cache.clear()
}

/** Align cached values onto the chart's current bar times (by ms timestamp). */
export function alignSeriesToTimes(
  barTimes: readonly number[],
  cached: CachedSeries | undefined,
  plotKey: string
): Array<number | null | undefined> {
  if (!cached) return barTimes.map(() => null)
  const values = cached.series[plotKey] ?? []
  const byTime = new Map<number, number | null>()
  for (let i = 0; i < cached.barTimes.length; i++) {
    byTime.set(cached.barTimes[i], values[i] ?? null)
  }
  return barTimes.map((t) => (byTime.has(t) ? byTime.get(t)! : null))
}

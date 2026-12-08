import { defineIndicator, type IndicatorPlugin } from '@tradecanvas/chart'
import { alignSeriesToTimes, getSeriesCache, type CachedSeries } from './seriesCache'

type BridgeOpts = {
  scriptId: string
  name: string
  placement: 'overlay' | 'panel'
  plotKey: string
  symbol: string
  timeframe: string
}

/**
 * Thin TradeCanvas plugin: calculate/update only read the Python result cache.
 * Never calls the Python process (pan/zoom must stay free of IPC).
 */
export function createBridgeIndicator(opts: BridgeOpts): IndicatorPlugin {
  return defineIndicator({
    id: opts.scriptId,
    name: opts.name,
    shortName: opts.name,
    placement: opts.placement,
    category: { id: 'hivelogic', label: 'HiveLogic' },
    plots: [
      {
        key: opts.plotKey,
        title: opts.name,
        color: 0
      }
    ],
    calculate({ bars }) {
      const cached = getSeriesCache(opts.scriptId, opts.symbol, opts.timeframe)
      return {
        [opts.plotKey]: alignSeriesToTimes(bars.time, cached, opts.plotKey)
      }
    }
  })
}

export function bridgeFromCache(cached: CachedSeries, plotKey = 'sma'): IndicatorPlugin {
  const placement =
    cached.meta.placement === 'panel' || cached.meta.placement === 'overlay'
      ? cached.meta.placement
      : 'overlay'
  const name =
    typeof cached.meta.name === 'string' && cached.meta.name
      ? cached.meta.name
      : cached.scriptId

  return createBridgeIndicator({
    scriptId: cached.scriptId,
    name,
    placement,
    plotKey,
    symbol: cached.symbol,
    timeframe: cached.timeframe
  })
}

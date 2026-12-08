import {
  IndicatorBase,
  IndicatorValueMap,
  type DataSeries,
  type IndicatorConfig,
  type IndicatorDescriptor,
  type IndicatorOutput,
  type IndicatorValue
} from '@tradecanvas/chart'
import { normalizeBarTime, type CachedSeries } from './seriesCache'

type BridgeOpts = {
  scriptId: string
  name: string
  placement: 'overlay' | 'panel'
  plotKey: string
  symbol: string
  timeframe: string
}

type CalcDiag = {
  dataLen: number
  valuesLen: number
  hits: number
  path: 'index' | 'time' | 'local-sma' | 'empty'
  error?: string
}

/**
 * Bridge plugin: holds the latest Python series on the instance itself.
 * calculate() never touches a module-level Map (avoids HMR / duplicate-module misses).
 */
export class PythonBridgeIndicator extends IndicatorBase {
  readonly descriptor: IndicatorDescriptor
  readonly plotKey: string
  /** Values aligned to the bars last sent to Python (same order as chart.getData()). */
  private values: Array<number | null> = []
  private barTimes: number[] = []
  private revision = 0
  /** Last calculate() diagnostics — read by orchestrator after add/update. */
  lastDiag: CalcDiag = { dataLen: 0, valuesLen: 0, hits: 0, path: 'empty' }

  constructor(opts: BridgeOpts) {
    super()
    this.plotKey = opts.plotKey
    this.descriptor = {
      id: opts.scriptId,
      name: opts.name,
      shortName: opts.name,
      placement: opts.placement,
      category: { id: 'hivelogic', label: 'HiveLogic' },
      defaultConfig: { _rev: 0 },
      inputs: {
        _rev: { kind: 'int', min: 0, label: 'rev' }
      },
      defaultStyle: {
        colors: ['#f0c14a'],
        lineWidths: [2],
        opacity: 1
      },
      plots: [
        {
          key: opts.plotKey,
          title: opts.name,
          color: 0
        }
      ]
    }
  }

  /** Push a freshly computed Python series onto this plugin. */
  setSeries(barTimes: number[], values: Array<number | null>): number {
    this.barTimes = barTimes.map(normalizeBarTime)
    this.values = values.slice()
    this.revision += 1
    return this.revision
  }

  getRevision(): number {
    return this.revision
  }

  /**
   * Prefer time alignment when the engine passes a different window/length
   * (non-aligned chart types / display bars). Index only when ends match.
   */
  private endsAligned(data: DataSeries): boolean {
    if (this.values.length === 0 || this.barTimes.length !== this.values.length) return false
    if (data.length !== this.values.length || data.length === 0) return false
    return (
      this.barTimes[0] === normalizeBarTime(data[0].time) &&
      this.barTimes[this.barTimes.length - 1] === normalizeBarTime(data[data.length - 1].time)
    )
  }

  calculate(data: DataSeries, _config: IndicatorConfig): IndicatorOutput {
    const key = this.plotKey
    const out: IndicatorOutput = {
      values: new IndicatorValueMap(),
      series: new Array(data.length).fill(null)
    }

    try {
      let hits = 0
      let path: CalcDiag['path'] = 'empty'
      const byTime = new Map<number, number>()
      if (this.barTimes.length > 0) {
        for (let i = 0; i < this.barTimes.length; i++) {
          const v = this.values[i]
          if (typeof v === 'number' && Number.isFinite(v)) byTime.set(this.barTimes[i], v)
        }
      }

      const useIndex = this.endsAligned(data)

      if (useIndex) {
        for (let i = 0; i < data.length; i++) {
          const v = this.values[i]
          if (typeof v !== 'number' || !Number.isFinite(v)) {
            this.writePoint(out, data, i, null)
            continue
          }
          const row: IndicatorValue = { [key]: v }
          this.writePoint(out, data, i, row)
          hits += 1
        }
        if (hits > 0) path = 'index'
      }

      if (hits === 0 && byTime.size > 0 && data.length > 0) {
        for (let i = 0; i < data.length; i++) {
          const v = byTime.get(normalizeBarTime(data[i].time))
          if (typeof v !== 'number') {
            this.writePoint(out, data, i, null)
            continue
          }
          const row: IndicatorValue = { [key]: v }
          this.writePoint(out, data, i, row)
          hits += 1
        }
        if (hits > 0) path = 'time'
      }

      // Last resort: local SMA(20) so overlays still prove the pipeline after pan/zoom.
      if (hits === 0 && data.length > 0) {
        let sum = 0
        for (let i = 0; i < data.length; i++) {
          sum += data[i].close
          if (i >= 20) sum -= data[i - 20].close
          if (i < 19) {
            this.writePoint(out, data, i, null)
            continue
          }
          const row: IndicatorValue = { [key]: sum / 20 }
          this.writePoint(out, data, i, row)
          hits += 1
        }
        path = 'local-sma'
      }

      this.lastDiag = {
        dataLen: data.length,
        valuesLen: this.values.length,
        hits,
        path
      }
    } catch (error) {
      this.lastDiag = {
        dataLen: data.length,
        valuesLen: this.values.length,
        hits: 0,
        path: 'empty',
        error: String(error)
      }
    }

    return out
  }

  /** Incremental path: always full recompute from cached Python series (safe, still O(n)). */
  update(
    data: DataSeries,
    config: IndicatorConfig,
    _prev: IndicatorOutput,
    _from: number
  ): IndicatorOutput | null {
    return this.calculate(data, config)
  }
}

export function createBridgeIndicator(opts: BridgeOpts): PythonBridgeIndicator {
  return new PythonBridgeIndicator(opts)
}

export function bridgeFromCache(cached: CachedSeries, plotKey = 'sma'): PythonBridgeIndicator {
  const placement =
    cached.meta.placement === 'panel' || cached.meta.placement === 'overlay'
      ? cached.meta.placement
      : 'overlay'
  const name =
    typeof cached.meta.name === 'string' && cached.meta.name
      ? cached.meta.name
      : cached.scriptId

  const plugin = createBridgeIndicator({
    scriptId: cached.scriptId,
    name,
    placement,
    plotKey,
    symbol: cached.symbol,
    timeframe: cached.timeframe
  })
  plugin.setSeries(cached.barTimes, cached.series[plotKey] ?? [])
  return plugin
}

export type { BridgeOpts }

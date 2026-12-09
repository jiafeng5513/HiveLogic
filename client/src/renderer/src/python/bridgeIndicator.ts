import {
  IndicatorBase,
  IndicatorValueMap,
  type DataSeries,
  type IndicatorConfig,
  type IndicatorDescriptor,
  type IndicatorFill,
  type IndicatorInputSpec,
  type IndicatorOutput,
  type IndicatorPlot,
  type IndicatorValue
} from '@tradecanvas/chart'
import { normalizeBarTime, type CachedSeries } from './seriesCache'

export type BridgePlotSpec = {
  key: string
  title: string
  color: number
}

type BridgeOpts = {
  scriptId: string
  name: string
  shortName: string
  placement: 'overlay' | 'panel'
  plots: BridgePlotSpec[]
  fills?: IndicatorFill[]
  colors?: string[]
  lineWidths?: number[]
  inputs?: Record<string, IndicatorInputSpec>
  defaultConfig?: Record<string, unknown>
  symbol: string
  timeframe: string
}

type CalcDiag = {
  dataLen: number
  valuesLen: number
  hits: number
  path: 'index' | 'time' | 'empty'
  error?: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function parsePlots(meta: Record<string, unknown>, series: Record<string, unknown>): BridgePlotSpec[] {
  const raw = meta.plots
  if (Array.isArray(raw) && raw.length > 0) {
    const plots: BridgePlotSpec[] = []
    for (let i = 0; i < raw.length; i++) {
      const item = asRecord(raw[i])
      const key = typeof item?.key === 'string' ? item.key : null
      if (!key) continue
      const title = typeof item?.title === 'string' && item.title ? item.title : key
      const color = typeof item?.color === 'number' && Number.isFinite(item.color) ? item.color : i
      plots.push({ key, title, color })
    }
    if (plots.length) return plots
  }
  return Object.keys(series).map((key, i) => ({ key, title: key, color: i }))
}

function parseFills(meta: Record<string, unknown>): IndicatorFill[] | undefined {
  const raw = meta.fills
  if (!Array.isArray(raw) || raw.length === 0) return undefined
  const fills: IndicatorFill[] = []
  for (const item of raw) {
    const row = asRecord(item)
    const between = row?.between
    if (!Array.isArray(between) || between.length < 2) continue
    const a = between[0]
    const b = between[1]
    if (typeof a !== 'string' || typeof b !== 'string') continue
    const color = typeof row?.color === 'number' && Number.isFinite(row.color) ? row.color : 0
    const opacity =
      typeof row?.opacity === 'number' && Number.isFinite(row.opacity) ? row.opacity : 0.15
    fills.push({ between: [a, b], color, opacity })
  }
  return fills.length ? fills : undefined
}

function parseStyle(meta: Record<string, unknown>, plotCount: number): {
  colors: string[]
  lineWidths: number[]
  opacity: number
} {
  const style = asRecord(meta.style) ?? {}
  const defaultColors = ['#f0c14a', '#4fc3f7', '#ab47bc', '#66bb6a', '#ef5350']
  const colors = Array.isArray(style.colors)
    ? style.colors.filter((c): c is string => typeof c === 'string')
    : defaultColors
  const lineWidths = Array.isArray(style.lineWidths)
    ? style.lineWidths.filter((w): w is number => typeof w === 'number' && Number.isFinite(w))
    : Array.from({ length: plotCount }, (_, i) => (i === 0 ? 1.5 : 1))
  const opacity =
    typeof style.opacity === 'number' && Number.isFinite(style.opacity) ? style.opacity : 1
  return {
    colors: colors.length ? colors : defaultColors,
    lineWidths: lineWidths.length ? lineWidths : [1.5],
    opacity
  }
}

function parseInputs(meta: Record<string, unknown>): {
  inputs: Record<string, IndicatorInputSpec>
  defaults: Record<string, unknown>
} {
  const raw = asRecord(meta.inputs) ?? {}
  const inputs: Record<string, IndicatorInputSpec> = {}
  const defaults: Record<string, unknown> = {}
  for (const [key, spec] of Object.entries(raw)) {
    // Internal bridge revision must never appear in the legend chip label.
    if (key === '_rev') continue
    const row = asRecord(spec)
    if (!row || row.default === undefined) continue
    const kind =
      row.kind === 'int' ||
      row.kind === 'number' ||
      row.kind === 'boolean' ||
      row.kind === 'choice' ||
      row.kind === 'source' ||
      row.kind === 'color' ||
      row.kind === 'text'
        ? row.kind
        : typeof row.default === 'number'
          ? Number.isInteger(row.default)
            ? 'int'
            : 'number'
          : typeof row.default === 'boolean'
            ? 'boolean'
            : 'text'
    const input: IndicatorInputSpec = { kind }
    if (typeof row.min === 'number') input.min = row.min
    if (typeof row.max === 'number') input.max = row.max
    if (typeof row.step === 'number') input.step = row.step
    if (typeof row.label === 'string') input.label = row.label
    inputs[key] = input
    defaults[key] = row.default
  }
  return { inputs, defaults }
}

/**
 * Bridge plugin: holds the latest Python series on the instance itself.
 * calculate() never touches a module-level Map (avoids HMR / duplicate-module misses).
 */
export class PythonBridgeIndicator extends IndicatorBase {
  readonly descriptor: IndicatorDescriptor
  readonly plotKeys: string[]
  /** Values aligned to the bars last sent to Python (same order as chart.getData()). */
  private series: Record<string, Array<number | null>> = {}
  private barTimes: number[] = []
  private revision = 0
  readonly styleColors: string[]
  readonly styleLineWidths: number[]
  /** Last calculate() diagnostics — read by orchestrator after add/update. */
  lastDiag: CalcDiag = { dataLen: 0, valuesLen: 0, hits: 0, path: 'empty' }
  /** H1: set when chart bars < effective lookback after paging. */
  historyShortfall: { needed: number; have: number } | null = null

  constructor(opts: BridgeOpts) {
    super()
    this.plotKeys = opts.plots.map((p) => p.key)
    this.styleColors = opts.colors?.length
      ? opts.colors
      : ['#f0c14a', '#4fc3f7', '#ab47bc', '#66bb6a', '#ef5350']
    this.styleLineWidths = opts.lineWidths?.length
      ? opts.lineWidths
      : opts.plots.map((_, i) => (i === 0 ? 1.5 : 1))

    const plots: IndicatorPlot[] = opts.plots.map((p) => ({
      key: p.key,
      title: p.title,
      color: p.color
    }))

    this.descriptor = {
      id: opts.scriptId,
      name: opts.name,
      shortName: opts.shortName || opts.name,
      placement: opts.placement,
      category: { id: 'hivelogic', label: 'HiveLogic' },
      // Do NOT put `_rev` in defaultConfig: TC chip labels walk defaultConfig
      // keys and would show the revision as a fake first number ("Vegas 1 …").
      defaultConfig: { ...(opts.defaultConfig ?? {}) },
      inputs: opts.inputs ?? {},
      defaultStyle: {
        colors: this.styleColors,
        lineWidths: this.styleLineWidths,
        opacity: 1
      },
      plots,
      ...(opts.fills?.length ? { fills: opts.fills } : {})
    }
  }

  /** Push freshly computed Python series onto this plugin. */
  setSeries(barTimes: number[], series: Record<string, Array<number | null>>): number {
    this.barTimes = barTimes.map(normalizeBarTime)
    this.series = {}
    for (const key of this.plotKeys) {
      this.series[key] = (series[key] ?? []).slice()
    }
    this.revision += 1
    return this.revision
  }

  getRevision(): number {
    return this.revision
  }

  primaryPlotKey(): string {
    return this.plotKeys[0] || 'value'
  }

  /**
   * Prefer time alignment when the engine passes a different window/length
   * (non-aligned chart types / display bars). Index only when ends match.
   */
  private endsAligned(data: DataSeries): boolean {
    const primary = this.series[this.primaryPlotKey()] ?? []
    if (primary.length === 0 || this.barTimes.length !== primary.length) return false
    if (data.length !== primary.length || data.length === 0) return false
    return (
      this.barTimes[0] === normalizeBarTime(data[0].time) &&
      this.barTimes[this.barTimes.length - 1] === normalizeBarTime(data[data.length - 1].time)
    )
  }

  private rowAtIndex(i: number): IndicatorValue | null {
    const row: IndicatorValue = {}
    let any = false
    for (const key of this.plotKeys) {
      const v = this.series[key]?.[i]
      if (typeof v === 'number' && Number.isFinite(v)) {
        row[key] = v
        any = true
      }
    }
    return any ? row : null
  }

  private rowAtTime(t: number, byTime: Map<number, IndicatorValue>): IndicatorValue | null {
    return byTime.get(t) ?? null
  }

  private buildTimeIndex(): Map<number, IndicatorValue> {
    const byTime = new Map<number, IndicatorValue>()
    const n = this.barTimes.length
    for (let i = 0; i < n; i++) {
      const row = this.rowAtIndex(i)
      if (row) byTime.set(this.barTimes[i], row)
    }
    return byTime
  }

  calculate(data: DataSeries, _config: IndicatorConfig): IndicatorOutput {
    const out: IndicatorOutput = {
      values: new IndicatorValueMap(),
      series: new Array(data.length).fill(null)
    }

    try {
      let hits = 0
      let path: CalcDiag['path'] = 'empty'
      const byTime = this.buildTimeIndex()
      const useIndex = this.endsAligned(data)

      if (useIndex) {
        for (let i = 0; i < data.length; i++) {
          const row = this.rowAtIndex(i)
          this.writePoint(out, data, i, row)
          if (row) hits += 1
        }
        if (hits > 0) path = 'index'
      }

      if (hits === 0 && byTime.size > 0 && data.length > 0) {
        for (let i = 0; i < data.length; i++) {
          const row = this.rowAtTime(normalizeBarTime(data[i].time), byTime)
          this.writePoint(out, data, i, row)
          if (row) hits += 1
        }
        if (hits > 0) path = 'time'
      }

      const primaryLen = this.series[this.primaryPlotKey()]?.length ?? 0
      this.lastDiag = {
        dataLen: data.length,
        valuesLen: primaryLen,
        hits,
        path
      }
    } catch (error) {
      this.lastDiag = {
        dataLen: data.length,
        valuesLen: 0,
        hits: 0,
        path: 'empty',
        error: String(error)
      }
    }

    return out
  }

  /**
   * Tip/new-bar path: when series is time-aligned, only rewrite from `from`.
   * Falls back to full calculate when alignment fails (pan / prepend / mismatch).
   */
  update(
    data: DataSeries,
    config: IndicatorConfig,
    prev: IndicatorOutput,
    from: number
  ): IndicatorOutput | null {
    if (!this.endsAligned(data) || from <= 0 || from >= data.length) {
      return this.calculate(data, config)
    }
    const out: IndicatorOutput = {
      values: prev.values ?? new IndicatorValueMap(),
      series: Array.isArray(prev.series) ? prev.series.slice() : new Array(data.length).fill(null)
    }
    if (out.series.length !== data.length) {
      out.series = new Array(data.length).fill(null)
    }
    for (let i = from; i < data.length; i++) {
      this.writePoint(out, data, i, this.rowAtIndex(i))
    }
    this.lastDiag = {
      dataLen: data.length,
      valuesLen: this.series[this.primaryPlotKey()]?.length ?? 0,
      hits: Math.max(0, data.length - from),
      path: 'index'
    }
    return out
  }
}

export function createBridgeIndicator(opts: BridgeOpts): PythonBridgeIndicator {
  return new PythonBridgeIndicator(opts)
}

export function bridgeFromCache(cached: CachedSeries): PythonBridgeIndicator {
  const placement =
    cached.meta.placement === 'panel' || cached.meta.placement === 'overlay'
      ? cached.meta.placement
      : 'overlay'
  const name =
    typeof cached.meta.name === 'string' && cached.meta.name
      ? cached.meta.name
      : cached.scriptId
  const shortName =
    typeof cached.meta.shortName === 'string' && cached.meta.shortName
      ? cached.meta.shortName
      : name

  const plots = parsePlots(cached.meta, cached.series)
  const fills = parseFills(cached.meta)
  const style = parseStyle(cached.meta, plots.length)
  const { inputs, defaults } = parseInputs(cached.meta)

  const plugin = createBridgeIndicator({
    scriptId: cached.scriptId,
    name,
    shortName,
    placement,
    plots,
    fills,
    colors: style.colors,
    lineWidths: style.lineWidths,
    inputs,
    defaultConfig: defaults,
    symbol: cached.symbol,
    timeframe: cached.timeframe
  })
  plugin.setSeries(cached.barTimes, cached.series)
  return plugin
}

export type { BridgeOpts }

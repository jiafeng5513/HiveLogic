import {
  IndicatorBase,
  IndicatorValueMap,
  type DataSeries,
  type IndicatorConfig,
  type IndicatorDescriptor,
  type IndicatorDrawing,
  type IndicatorFill,
  type IndicatorInputSpec,
  type IndicatorMarkerPosition,
  type IndicatorMarkerShape,
  type IndicatorOutput,
  type IndicatorPlot,
  type IndicatorPlotKind,
  type IndicatorScale,
  type IndicatorValue
} from '@tradecanvas/chart'
import { mapDrawingsToBars } from './mapDrawings'
import { normalizeBarTime, type CachedSeries } from './seriesCache'

type LineStyle = NonNullable<IndicatorPlot['lineStyle']>
type LevelLook = NonNullable<IndicatorDescriptor['levelLooks']>[number]

const PLOT_KINDS = new Set<string>([
  'line',
  'histogram',
  'dots',
  'step',
  'markers',
  'background',
  'area',
  'barColor'
])
const MARKER_SHAPES = new Set<string>([
  'dot',
  'triangleUp',
  'triangleDown',
  'arrowUp',
  'arrowDown',
  'square',
  'diamond',
  'cross',
  'xCross',
  'labelUp',
  'labelDown'
])
const MARKER_POSITIONS = new Set<string>([
  'value',
  'aboveBar',
  'belowBar',
  'top',
  'bottom'
])
const LINE_STYLES = new Set<string>(['solid', 'dashed', 'dotted'])

export type BridgePlotSpec = {
  key: string
  title: string
  color: number
  kind?: IndicatorPlotKind
  shape?: IndicatorMarkerShape
  position?: IndicatorMarkerPosition
  text?: string
  textColor?: string
  paletteBy?: string
  colorBy?: string
  tone?: 'sign' | { field: string }
  downColor?: number
  width?: number
  opacity?: number
  lineStyle?: LineStyle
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
  levels?: number[]
  levelLooks?: LevelLook[]
  scale?: IndicatorScale
  palette?: string[]
  drawings?: unknown[]
  symbol: string
  timeframe: string
}

type CalcDiag = {
  dataLen: number
  valuesLen: number
  hits: number
  path: 'index' | 'time' | 'empty'
  drawings?: number
  drawingsDropped?: number
  error?: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function parsePlotExtras(item: Record<string, unknown>): Partial<BridgePlotSpec> {
  const extras: Partial<BridgePlotSpec> = {}
  const kind = item.kind
  if (typeof kind === 'string' && PLOT_KINDS.has(kind as IndicatorPlotKind)) {
    extras.kind = kind as IndicatorPlotKind
  }
  const shape = item.shape
  if (typeof shape === 'string' && MARKER_SHAPES.has(shape as IndicatorMarkerShape)) {
    extras.shape = shape as IndicatorMarkerShape
  }
  const position = item.position
  if (typeof position === 'string' && MARKER_POSITIONS.has(position as IndicatorMarkerPosition)) {
    extras.position = position as IndicatorMarkerPosition
  }
  if (typeof item.text === 'string') extras.text = item.text
  if (typeof item.textColor === 'string') extras.textColor = item.textColor
  if (typeof item.paletteBy === 'string' && item.paletteBy) extras.paletteBy = item.paletteBy
  if (typeof item.colorBy === 'string' && item.colorBy) extras.colorBy = item.colorBy
  if (item.tone === 'sign') {
    extras.tone = 'sign'
  } else {
    const tone = asRecord(item.tone)
    if (tone && typeof tone.field === 'string' && tone.field) {
      extras.tone = { field: tone.field }
    }
  }
  if (typeof item.downColor === 'number' && Number.isFinite(item.downColor)) {
    extras.downColor = item.downColor
  }
  if (typeof item.width === 'number' && Number.isFinite(item.width)) extras.width = item.width
  if (typeof item.opacity === 'number' && Number.isFinite(item.opacity)) extras.opacity = item.opacity
  const lineStyle = item.lineStyle
  if (typeof lineStyle === 'string' && LINE_STYLES.has(lineStyle as LineStyle)) {
    extras.lineStyle = lineStyle as LineStyle
  }
  return extras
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
      plots.push({ key, title, color, ...parsePlotExtras(item!) })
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
    const fill: IndicatorFill = { between: [a, b], color, opacity }
    if (typeof row?.paletteBy === 'string' && row.paletteBy) fill.paletteBy = row.paletteBy
    if (typeof row?.colorBy === 'string' && row.colorBy) fill.colorBy = row.colorBy
    fills.push(fill)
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

/** Map META input kind aliases onto TradeCanvas IndicatorInputKind. */
function mapInputKind(
  kind: unknown,
  defaultValue: unknown
): NonNullable<IndicatorInputSpec['kind']> {
  if (kind === 'int') return 'int'
  if (kind === 'float' || kind === 'number') return 'number'
  if (kind === 'bool' || kind === 'boolean') return 'boolean'
  if (kind === 'enum' || kind === 'choice') return 'choice'
  if (kind === 'string' || kind === 'text') return 'text'
  if (kind === 'color') return 'color'
  if (kind === 'source') return 'source'
  if (typeof defaultValue === 'number') {
    return Number.isInteger(defaultValue) ? 'int' : 'number'
  }
  if (typeof defaultValue === 'boolean') return 'boolean'
  return 'text'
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
    const kind = mapInputKind(row.kind, row.default)
    const input: IndicatorInputSpec = { kind }
    if (typeof row.min === 'number') input.min = row.min
    if (typeof row.max === 'number') input.max = row.max
    if (typeof row.step === 'number') input.step = row.step
    if (typeof row.label === 'string') input.label = row.label
    if (Array.isArray(row.options) && row.options.length > 0) {
      input.options = row.options as IndicatorInputSpec['options']
    }
    inputs[key] = input
    defaults[key] = row.default
  }
  return { inputs, defaults }
}

function parseLevels(meta: Record<string, unknown>): number[] | undefined {
  const raw = meta.levels
  if (!Array.isArray(raw) || raw.length === 0) return undefined
  const levels = raw.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  return levels.length ? levels : undefined
}

function parseLevelLooks(meta: Record<string, unknown>): LevelLook[] | undefined {
  const raw = meta.levelLooks
  if (!Array.isArray(raw) || raw.length === 0) return undefined
  const looks: LevelLook[] = []
  for (const item of raw) {
    const row = asRecord(item)
    if (!row || typeof row.price !== 'number' || !Number.isFinite(row.price)) continue
    const look: LevelLook = { price: row.price }
    if (typeof row.color === 'string') look.color = row.color
    if (typeof row.title === 'string') look.title = row.title
    if (typeof row.lineStyle === 'string' && LINE_STYLES.has(row.lineStyle)) {
      look.lineStyle = row.lineStyle as LineStyle
    }
    looks.push(look)
  }
  return looks.length ? looks : undefined
}

function parseScale(meta: Record<string, unknown>): IndicatorScale | undefined {
  const row = asRecord(meta.scale)
  if (!row) return undefined
  const scale: IndicatorScale = {}
  if (typeof row.min === 'number' && Number.isFinite(row.min)) scale.min = row.min
  if (typeof row.max === 'number' && Number.isFinite(row.max)) scale.max = row.max
  if (typeof row.zero === 'boolean') scale.zero = row.zero
  return Object.keys(scale).length ? scale : undefined
}

function toIndicatorPlot(p: BridgePlotSpec, colors: string[]): IndicatorPlot {
  const plot: IndicatorPlot = {
    key: p.key,
    title: p.title,
    color: p.color
  }
  if (p.kind) plot.kind = p.kind
  if (p.shape) plot.shape = p.shape
  if (p.position) plot.position = p.position
  if (p.text != null) plot.text = p.text
  // Let TradeCanvas choose contrasting text on solid, same-colour label backgrounds.
  const invisibleLabel = (p.shape === 'labelUp' || p.shape === 'labelDown') &&
    !p.paletteBy && !p.colorBy && p.textColor?.toLowerCase() === colors[p.color]?.toLowerCase()
  if (p.textColor != null && !invisibleLabel) plot.textColor = p.textColor
  if (p.paletteBy) plot.paletteBy = p.paletteBy
  if (p.colorBy) plot.colorBy = p.colorBy
  if (p.tone) plot.tone = p.tone
  if (p.downColor != null) plot.downColor = p.downColor
  if (p.width != null) plot.width = p.width
  if (p.opacity != null) plot.opacity = p.opacity
  if (p.lineStyle) plot.lineStyle = p.lineStyle
  return plot
}

/**
 * Bridge plugin: holds the latest Python series on the instance itself.
 * calculate() never touches a module-level Map (avoids HMR / duplicate-module misses).
 */
export class PythonBridgeIndicator extends IndicatorBase {
  readonly descriptor: IndicatorDescriptor
  readonly plotKeys: string[]
  /** All series keys (plots + paletteBy/colorBy auxiliaries). */
  private seriesKeys: string[] = []
  /** Values aligned to the bars last sent to Python (same order as chart.getData()). */
  private series: Record<string, Array<number | null>> = {}
  private barTimes: number[] = []
  private palette: string[] | undefined
  private rawDrawings: unknown[] = []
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
    this.seriesKeys = [...this.plotKeys]
    this.palette = opts.palette?.length ? [...opts.palette] : undefined
    this.rawDrawings = opts.drawings?.length ? [...opts.drawings] : []
    this.styleColors = opts.colors?.length
      ? opts.colors
      : ['#f0c14a', '#4fc3f7', '#ab47bc', '#66bb6a', '#ef5350']
    this.styleLineWidths = opts.lineWidths?.length
      ? opts.lineWidths
      : opts.plots.map((_, i) => (i === 0 ? 1.5 : 1))

    const plots: IndicatorPlot[] = opts.plots.map(p => toIndicatorPlot(p, this.styleColors))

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
      ...(opts.fills?.length ? { fills: opts.fills } : {}),
      ...(opts.levels?.length ? { levels: opts.levels } : {}),
      ...(opts.levelLooks?.length ? { levelLooks: opts.levelLooks } : {}),
      ...(opts.scale ? { scale: opts.scale } : {})
    }
  }

  /** Push freshly computed Python series onto this plugin (all keys, not only plots). */
  setSeries(
    barTimes: number[],
    series: Record<string, Array<number | null>>,
    palette?: string[],
    drawings?: unknown[]
  ): number {
    this.barTimes = barTimes.map(normalizeBarTime)
    this.series = {}
    const keys = new Set<string>([...this.plotKeys, ...Object.keys(series)])
    // Keep paletteBy / colorBy / tone field keys even if empty in this frame.
    for (const plot of this.descriptor.plots ?? []) {
      if (plot.paletteBy) keys.add(plot.paletteBy)
      if (plot.colorBy) keys.add(plot.colorBy)
      if (plot.tone && typeof plot.tone === 'object' && plot.tone.field) {
        keys.add(plot.tone.field)
      }
    }
    for (const fill of this.descriptor.fills ?? []) {
      if (fill.paletteBy) keys.add(fill.paletteBy)
      if (fill.colorBy) keys.add(fill.colorBy)
    }
    this.seriesKeys = Array.from(keys)
    for (const key of this.seriesKeys) {
      this.series[key] = (series[key] ?? []).slice()
    }
    this.palette = palette?.length ? [...palette] : undefined
    this.rawDrawings = drawings?.length ? [...drawings] : []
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
    for (const key of this.seriesKeys) {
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

  private attachPalette(out: IndicatorOutput): void {
    if (this.palette?.length) {
      out.palette = this.palette
    }
  }

  private attachDrawings(out: IndicatorOutput, data: DataSeries): void {
    const mapped = mapDrawingsToBars(this.rawDrawings, data)
    if (mapped.drawings.length) {
      out.drawings = mapped.drawings as IndicatorDrawing[]
    }
    this.lastDiag.drawings = mapped.drawings.length
    this.lastDiag.drawingsDropped = mapped.dropped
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

      this.attachPalette(out)
      this.attachDrawings(out, data)

      const primaryLen = this.series[this.primaryPlotKey()]?.length ?? 0
      this.lastDiag = {
        ...this.lastDiag,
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
    const series = Array.isArray(prev.series)
      ? prev.series.slice()
      : new Array(data.length).fill(null)
    if (series.length !== data.length) {
      series.length = 0
      for (let i = 0; i < data.length; i++) series.push(null)
    }
    const out: IndicatorOutput = {
      values: prev.values ?? new IndicatorValueMap(),
      series
    }
    for (let i = from; i < data.length; i++) {
      this.writePoint(out, data, i, this.rowAtIndex(i))
    }
    this.attachPalette(out)
    // Drawings are a full-frame snapshot (SR / Killzones redraw every bar).
    this.attachDrawings(out, data)
    this.lastDiag = {
      ...this.lastDiag,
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
  const levels = parseLevels(cached.meta)
  const levelLooks = parseLevelLooks(cached.meta)
  const scale = parseScale(cached.meta)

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
    levels,
    levelLooks,
    scale,
    palette: cached.palette,
    drawings: cached.drawings,
    symbol: cached.symbol,
    timeframe: cached.timeframe
  })
  plugin.setSeries(cached.barTimes, cached.series, cached.palette, cached.drawings)
  return plugin
}

export type { BridgeOpts }

import type { Calculation, IndicatorEvidence } from '../application/indicators'
import { readScript, rememberScript } from '../stores/scriptSettings'
import { toWorkspaceRelative } from '../utils/workspacePaths'
import { shallowReactive } from 'vue'
import type { Chart, OHLCBar } from '@tradecanvas/chart'
import { layoutStore } from '../stores/layout'
import { tabsStore } from '../stores/tabs'
import { workspaceStore } from '../stores/workspace'
import { chartHosts } from '../stores/chartHosts'
import { bridgeFromCache, type PythonBridgeIndicator } from './bridgeIndicator'
import { patchPythonLegendLabels } from './legendLabel'
import {
  clearSeriesCache,
  getSeriesCache,
  normalizeBarTime,
  setSeriesCache,
  type CachedSeries
} from './seriesCache'

let sourceEpoch = 0
export function invalidateSources(): void {
  sourceEpoch++
  queuedRefresh++
  runGeneration++
  clearSeriesCache()
  schedulePythonRecalculate('fs-watch', 300)
}

let requestSeq = 0
let runGeneration = 0
let queuedRefresh = 0
let inFlight: Promise<void> | null = null
let emptyBarsRetries = 0
let softRetries = 0
let scheduleTimer: number | undefined
let scheduleRaf: number | undefined
// A quiet market may cross a candle boundary without a data-update event.
const closeTimers = new WeakMap<Chart, { at: number; timer: number }>()

function scheduleConfirmation(chart: Chart, at: number): void {
  const previous = closeTimers.get(chart)
  if (previous?.at === at) return
  if (previous) window.clearTimeout(previous.timer)
  const timer = window.setTimeout(() => {
    closeTimers.delete(chart)
    if (resolveActiveChart().chart === chart && enabledIndicatorScripts().length) {
      void recalculateActivePythonIndicator('candle-close')
    }
  }, Math.max(0, at - Date.now()))
  closeTimers.set(chart, { at, timer })
}

let pendingScheduleReason: string | null = null
/** One live bridge plugin per chart+scriptId so setSeries mutates the active instance. */
const livePlugins = new WeakMap<Chart, Map<string, PythonBridgeIndicator>>()
/** Last bar+inputs fingerprint per chart+script — skip recalc on pan/zoom / duplicate dataUpdate. */
const barFingerprints = new WeakMap<Chart, Map<string, string>>()
/** scriptPath → META.id after a successful calculate. */
const scriptIdByPath = new Map<string, string>()
/**
 * Charts whose auto-scale we turned off when adding an overlay, so distant
 * tunnels (Vegas long EMAs, etc.) do not crush the candle scale. Restored when
 * the last live Python overlay on that chart is removed.
 */
const autoScaleFrozenByUs = new WeakSet<Chart>()

function fingerprintKey(scriptPath: string): string {
  return scriptPath.replace(/\\/g, '/').toLowerCase()
}

function getBarFingerprint(chart: Chart, scriptPath: string): string | undefined {
  return barFingerprints.get(chart)?.get(fingerprintKey(scriptPath))
}

function setBarFingerprint(chart: Chart, scriptPath: string, fp: string): void {
  let map = barFingerprints.get(chart)
  if (!map) {
    map = new Map()
    barFingerprints.set(chart, map)
  }
  map.set(fingerprintKey(scriptPath), fp)
}

function clearBarFingerprint(chart: Chart, scriptPath: string): void {
  barFingerprints.get(chart)?.delete(fingerprintKey(scriptPath))
}

function enabledIndicatorScripts(): string[] {
  return [...workspaceStore.state.enabledIndicatorPaths]
}

function resolveActiveChart(): {
  tabId: string | null
  host: ReturnType<typeof chartHosts.get> | undefined
  widget: { getSymbol?: () => string; getTimeframe?: () => string; getChart?: () => Chart } | null
  chart: Chart | null
} {
  const tabId = tabsStore.state.activeTabId
  const host = tabId ? chartHosts.get(tabId) : undefined
  const widget = host?.getActiveWidget?.() ?? null
  const chart = host?.getActiveChart?.() ?? widget?.getChart?.() ?? null
  return { tabId, host, widget, chart }
}

function freezeOverlayAutoScale(chart: Chart): void {
  try {
    if (typeof chart.isAutoScale === 'function' && chart.isAutoScale()) {
      chart.setAutoScale(false)
      autoScaleFrozenByUs.add(chart)
    }
  } catch {
    // ignore
  }
}

function restoreOverlayAutoScaleIfIdle(chart: Chart): void {
  if (!autoScaleFrozenByUs.has(chart)) return
  const remaining = livePlugins.get(chart)?.size ?? 0
  if (remaining > 0) return
  autoScaleFrozenByUs.delete(chart)
  try {
    chart.setAutoScale(true)
  } catch {
    // ignore
  }
}

/** Remove a Python indicator instance from the active chart (capsule switch off). */
export function unloadPythonIndicator(scriptPath: string): void {
  const { chart } = resolveActiveChart()
  if (!chart) return
  const scriptId = scriptIdByPath.get(scriptPath) || stemScriptId(scriptPath)
  const byScript = livePlugins.get(chart)
  byScript?.delete(scriptId)
  completed.get(chart)?.delete(scriptId)
  failures.get(chart)?.delete(scriptPath)
  clearBarFingerprint(chart, scriptPath)
  for (const instanceId of listLiveInstances(chart, scriptId)) {
    try {
      chart.removeIndicator(instanceId)
    } catch {
      // ignore
    }
  }
  dropUnrestoredGhosts(chart, scriptId)
  restoreOverlayAutoScaleIfIdle(chart)
  layoutStore.appendLog(`[python] 已关闭指标 ${scriptId}`)
}

// Keep the provenance of the last mounted result even after an unsuccessful refresh.
const completed = new WeakMap<Chart, Map<string, Calculation>>()
export function indicatorEvidence(chart: Chart): IndicatorEvidence {
  return {
    results: completed.get(chart) ?? new Map(),
    failures: new Set([...(failures.get(chart)?.keys() ?? [])].map(indicatorScriptId)),
    enabled: new Set(enabledIndicatorScripts().map(indicatorScriptId)),
    epoch: sourceEpoch
  }
}

const lastMarket = new WeakMap<PythonBridgeIndicator, string>()
const failures = shallowReactive(new WeakMap<Chart, Map<string, string>>())
export function activeIndicatorErrors() {
  const { chart } = resolveActiveChart()
  return chart ? [...(failures.get(chart)?.values() ?? [])] : []
}
function currentMarket(chart: Chart) {
  const { widget } = resolveActiveChart()
  const tab = tabsStore.activeTab.value
  if (tab?.kind !== 'chart') return ''
  return JSON.stringify([workspaceStore.workspacePath.value, tab.exchange, tab.product,
    widget?.getSymbol?.() || chart.getSymbol?.() || tab.symbol,
    widget?.getTimeframe?.() || tab.timeframe])
}

function reportScriptError(
  chart: Chart, scriptPath: string,
  diagnostic: { message: string; file?: string | null; line?: number | null }
): void {
  const file = diagnostic.file || scriptPath
  const line = diagnostic.line ?? null
  const loc = line != null ? `:${line}` : ''
  clearBarFingerprint(chart, scriptPath)
  const id = scriptIdByPath.get(scriptPath) || stemScriptId(scriptPath)
  const plugin = livePlugins.get(chart)?.get(id)
  const retained = plugin && lastMarket.get(plugin) === currentMarket(chart)
  if (plugin && !retained) {
    // A failed refresh must never carry prices across symbols or timeframes.
    const revision = plugin.setSeries([], {})
    for (const instance of listLiveInstances(chart, id)) {
      const params = chart.getIndicatorConfig(instance)?.params
      chart.updateIndicator(instance, { ...params, _rev: revision } as never)
    }
    forceRecalculate(chart)
    lastMarket.delete(plugin)
  }
  const message = `更新失败${retained ? '，保留上次成功图层' : ''} ${file}${loc}: ${diagnostic.message}`
  if (!failures.has(chart)) failures.set(chart, shallowReactive(new Map<string, string>()))
  const errors = failures.get(chart)!
  if (errors.get(scriptPath) === message) return
  errors.set(scriptPath, message)
  layoutStore.appendLog('[python] ' + message, { file, line })
}

function nextRequestId(): string {
  requestSeq += 1
  return `req-${Date.now()}-${requestSeq}`
}

function toBars(data: OHLCBar[]): Array<{
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}> {
  return data.map((bar) => ({
    time: bar.time,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume
  }))
}

// Preserve legacy IDs for direct children. Nested scripts have a path identity even
// when two copies declare the same explicit SDK id.
function nestedId(path: string) {
  const relative = toWorkspaceRelative(workspaceStore.workspacePath.value, path)
  return relative?.startsWith('indicators/') && relative.slice('indicators/'.length).includes('/')
    ? 'nested/' + relative.slice('indicators/'.length) : ''
}

function resolveScriptId(meta: Record<string, unknown>, scriptPath: string): string {
  const nested = nestedId(scriptPath)
  if (nested) return nested
  if (typeof meta.id === 'string' && meta.id.trim()) return meta.id.trim()
  const base = scriptPath.split(/[/\\]/).pop() || 'indicator'
  return base.replace(/\.py$/i, '')
}

function firstPlotKey(meta: Record<string, unknown>, series: Record<string, unknown>): string {
  const plots = meta.plots
  if (Array.isArray(plots) && plots.length > 0) {
    const first = plots[0] as { key?: unknown }
    if (typeof first?.key === 'string' && first.key) return first.key
  }
  const keys = Object.keys(series)
  return keys[0] || 'sma'
}

function styleFromMeta(meta: Record<string, unknown>): {
  colors: string[]
  lineWidths: number[]
  opacity: number
} {
  const style =
    meta.style && typeof meta.style === 'object' && !Array.isArray(meta.style)
      ? (meta.style as Record<string, unknown>)
      : {}
  const colors = Array.isArray(style.colors)
    ? style.colors.filter((c): c is string => typeof c === 'string')
    : ['#f0c14a', '#4fc3f7', '#ab47bc']
  const lineWidths = Array.isArray(style.lineWidths)
    ? style.lineWidths.filter((w): w is number => typeof w === 'number' && Number.isFinite(w))
    : [1.5, 1, 1, 1, 1]
  const opacity =
    typeof style.opacity === 'number' && Number.isFinite(style.opacity) ? style.opacity : 1
  return { colors, lineWidths, opacity }
}

function stemScriptId(scriptPath: string): string {
  const nested = nestedId(scriptPath)
  if (nested) return nested
  const base = scriptPath.split(/[/\\]/).pop() || 'indicator'
  return base.replace(/\.py$/i, '')
}

function sanitizeInputs(params: Record<string, unknown> | undefined | null): Record<string, unknown> {
  if (!params) return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(params)) {
    if (key === '_rev') continue
    if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
      out[key] = value
    }
  }
  return out
}

/** Read current gear-dialog params for a Python indicator instance on this chart. */
function collectInputs(chart: Chart, scriptPath: string): Record<string, unknown> {
  const candidates = [
    scriptIdByPath.get(scriptPath),
    stemScriptId(scriptPath)
  ].filter((id): id is string => Boolean(id))

  const seen = new Set<string>()
  for (const scriptId of candidates) {
    if (seen.has(scriptId)) continue
    seen.add(scriptId)
    const instanceId = listLiveInstances(chart, scriptId)[0]
    if (!instanceId) continue
    try {
      const cfg = chart.getIndicatorConfig(instanceId)
      if (cfg?.id === scriptId) {
        const inputs = sanitizeInputs(cfg?.params as Record<string, unknown>)
        if (Object.keys(inputs).length) return inputs
      }
    } catch {
      // ignore
    }
  }
  return {}
}

function inputsFingerprint(inputs: Record<string, unknown>): string {
  const keys = Object.keys(inputs).sort()
  return JSON.stringify(keys.map(k => [k, inputs[k]]))
}

/**
 * Real engine instances only.
 * `getIndicatorSetup()` also returns layout `unrestoredIndicators` ghosts — do not remove/count those.
 */
function listLiveInstances(chart: Chart, pluginId: string): string[] {
  const anyChart = chart as unknown as {
    indicatorEngine?: {
      getActiveIndicators?: () => Array<{ id: string; instanceId: string }>
    }
  }
  try {
    const active = anyChart.indicatorEngine?.getActiveIndicators?.()
    if (Array.isArray(active)) {
      return active.filter((item) => item.id === pluginId).map((item) => item.instanceId)
    }
  } catch {
    // fall through
  }

  try {
    const setup = chart.getIndicatorSetup?.() ?? []
    return setup
      .filter((item) => item.id === pluginId)
      .map((item) => item.instanceId)
      .filter((id) => {
        try {
          return chart.getIndicatorConfig?.(id) != null
        } catch {
          return false
        }
      })
  } catch {
    return []
  }
}

/** Drop layout ghosts for this plugin so setup/autosave stop resurrecting empty duplicates. */
function dropUnrestoredGhosts(chart: Chart, pluginId: string): void {
  const anyChart = chart as unknown as {
    unrestoredIndicators?: Array<{ id?: string; instanceId?: string }>
  }
  const list = anyChart.unrestoredIndicators
  if (!Array.isArray(list) || list.length === 0) return
  anyChart.unrestoredIndicators = list.filter((item) => item?.id !== pluginId)
}

function paintInstance(
  chart: Chart,
  instanceId: string,
  style: { colors: string[]; lineWidths: number[]; opacity: number }
): void {
  try {
    chart.updateIndicatorStyle(instanceId, {
      colors: style.colors,
      lineWidths: style.lineWidths,
      opacity: style.opacity
    })
  } catch {
    // ignore
  }
  try {
    chart.setIndicatorVisible(instanceId, true)
  } catch {
    // ignore
  }
}

/** Constant META.levels plus numeric values of META.levelsFrom input keys. */
function resolveInstanceLevels(
  meta: Record<string, unknown>,
  params: Record<string, unknown>
): number[] | null {
  const levels: number[] = []
  if (Array.isArray(meta.levels)) {
    for (const value of meta.levels) {
      if (typeof value === 'number' && Number.isFinite(value)) levels.push(value)
    }
  }
  const fromKeys = Array.isArray(meta.levelsFrom) ? meta.levelsFrom : []
  for (const key of fromKeys) {
    if (typeof key !== 'string' || !key) continue
    const raw = params[key]
    const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN
    if (Number.isFinite(num)) levels.push(num)
  }
  return levels.length ? levels : null
}

function applyLevelsFrom(
  chart: Chart,
  instanceId: string,
  meta: Record<string, unknown>,
  params: Record<string, unknown>
): void {
  const levels = resolveInstanceLevels(meta, params)
  if (!levels) return
  // Chart.indicatorEngine is private in TC typings; reach it via unknown.
  const anyChart = chart as unknown as {
    indicatorEngine?: { setLevels?: (id: string, levels: readonly number[] | null) => boolean }
    setLevels?: (id: string, levels: readonly number[] | null) => boolean
  }
  try {
    if (typeof anyChart.setLevels === 'function') {
      anyChart.setLevels(instanceId, levels)
      return
    }
    anyChart.indicatorEngine?.setLevels?.(instanceId, levels)
  } catch {
    // ignore — older TC builds without setLevels
  }
}

/** Bars the engine actually feeds into calculate. */
function engineBars(chart: Chart): OHLCBar[] {
  const anyChart = chart as unknown as { indicatorBars?: () => OHLCBar[] }
  try {
    if (typeof anyChart.indicatorBars === 'function') {
      const bars = anyChart.indicatorBars()
      if (Array.isArray(bars) && bars.length > 0) return bars
    }
  } catch {
    // fall through
  }
  return chart.getData()
}

/** Extra bars past lookback so long EMAs have a short visible segment after warm-up. */
const LOOKBACK_VISIBLE_BUFFER = 80
/** Cap pages per ensure (Binance ≤1000/page). */
const LOOKBACK_MAX_PAGES = 20

type HistoryShortfall = { needed: number; have: number }

/**
 * Page older history until bars ≥ lookback + buffer, or the feed reports no more.
 * H1: demand comes from META.lookback / inputs — not from user zoom.
 */
async function ensureLookbackBars(
  chart: Chart,
  needed: number
): Promise<{ length: number; shortfall: HistoryShortfall | null; pages: number }> {
  const have0 = chart.getData().length
  if (needed <= 0) return { length: have0, shortfall: null, pages: 0 }

  const target = needed + LOOKBACK_VISIBLE_BUFFER
  const anyChart = chart as unknown as {
    loadMoreHistory?: () => Promise<number>
    hasMoreHistory?: () => boolean
    isLoadingHistory?: () => boolean
  }
  if (typeof anyChart.loadMoreHistory !== 'function') {
    const have = chart.getData().length
    return {
      length: have,
      shortfall: have < needed ? { needed, have } : null,
      pages: 0
    }
  }

  let pages = 0
  while (chart.getData().length < target && pages < LOOKBACK_MAX_PAGES) {
    try {
      if (typeof anyChart.hasMoreHistory === 'function' && !anyChart.hasMoreHistory()) break
      if (typeof anyChart.isLoadingHistory === 'function' && anyChart.isLoadingHistory()) {
        await new Promise((r) => window.setTimeout(r, 120))
        continue
      }
      const added = await anyChart.loadMoreHistory()
      pages += 1
      if (!added || added <= 0) break
    } catch (error) {
      layoutStore.appendLog(`[python] 补史失败: ${String(error)}`)
      break
    }
  }

  const have = chart.getData().length
  return {
    length: have,
    shortfall: have < needed ? { needed, have } : null,
    pages
  }
}

/** Ask the engine to recompute with the bars it uses for indicators (not a one-off getData snapshot). */
function forceRecalculate(chart: Chart): void {
  const bars = engineBars(chart)
  const anyChart = chart as unknown as {
    indicatorEngine?: { recalculateAll?: (data: OHLCBar[]) => void }
  }
  try {
    anyChart.indicatorEngine?.recalculateAll?.(bars)
  } catch (error) {
    layoutStore.appendLog(`[python] forceRecalc 失败: ${String(error)}`)
  }
}

function countPlotHits(
  out: { series?: Array<Record<string, unknown> | null> | null } | null | undefined,
  plotKey: string
): { nonNull: number; sample: number | null; seriesLen: number; keys: string } {
  const series = out?.series
  let nonNull = 0
  let sample: number | null = null
  let keys = ''
  if (!Array.isArray(series)) {
    return { nonNull: 0, sample: null, seriesLen: -1, keys: out == null ? 'out=null' : 'no-series' }
  }
  for (let i = series.length - 1; i >= 0; i--) {
    const row = series[i]
    if (!row || typeof row !== 'object') continue
    if (!keys) keys = Object.keys(row).join(',')
    const v = row[plotKey]
    if (typeof v === 'number' && Number.isFinite(v)) {
      nonNull += 1
      if (sample == null) sample = v
      if (nonNull >= 3) break
    }
  }
  return { nonNull, sample, seriesLen: series.length, keys: keys || '(empty-rows)' }
}

function applyToChart(
  chart: Chart,
  cached: CachedSeries,
  plotKey: string,
  historyShortfall: HistoryShortfall | null = null
): string | null {
  const pluginId = cached.scriptId
  const style = styleFromMeta(cached.meta)
  let byScript = livePlugins.get(chart)
  if (!byScript) {
    byScript = new Map()
    livePlugins.set(chart, byScript)
  }

  // Always rebuild from META so shortName / plots / fills stay in sync with the script.
  const plugin = bridgeFromCache(cached)
  plugin.historyShortfall = historyShortfall
  byScript.set(pluginId, plugin)
  lastMarket.set(plugin, currentMarket(chart))

  try {
    chart.registerIndicator(plugin)
  } catch (error) {
    layoutStore.appendLog(`注册桥接指标失败: ${String(error)}`)
    return null
  }

  dropUnrestoredGhosts(chart, pluginId)

  // Keep a single live instance: update in place (no remove+readd — that races with layout ghosts / pan).
  const existing = listLiveInstances(chart, pluginId)
  let instanceId: string | null = existing[0] ?? null
  const isNewInstance = !instanceId
  const placement =
    cached.meta.placement === 'panel' || cached.meta.placement === 'overlay'
      ? cached.meta.placement
      : 'overlay'

  for (const extra of existing.slice(1)) {
    try {
      chart.removeIndicator(extra)
    } catch {
      // ignore
    }
  }

  // TradeCanvas auto-scale fits price-pane overlays. Distant tunnels (Vegas long
  // EMAs) would crush candles — freeze the current candle scale before first add.
  if (isNewInstance && placement === 'overlay') {
    freezeOverlayAutoScale(chart)
  }

  try {
    if (instanceId) {
      // Snapshot params BEFORE replaceIndicator — TC may reset to defaultConfig on replace.
      const prev = sanitizeInputs(
        chart.getIndicatorConfig(instanceId)?.params as Record<string, unknown>
      )
      try {
        chart.replaceIndicator(plugin)
      } catch {
        // first generations may not need replace
      }
      // Preserve gear/params-panel values; only bump _rev to force a redraw with new series.
      chart.updateIndicator(instanceId, {
        ...plugin.descriptor.defaultConfig,
        ...prev,
        _rev: plugin.getRevision()
      } as never)
    } else {
      instanceId = chart.addIndicator(pluginId as never, {
        ...plugin.descriptor.defaultConfig,
        ...cached.overrides,
        _rev: plugin.getRevision()
      } as never)
    }
  } catch (error) {
    layoutStore.appendLog(`上图失败: ${String(error)}`)
    return null
  }

  if (!instanceId) {
    layoutStore.appendLog(
      `上图失败: addIndicator('${pluginId}') 返回 null · allowed=${String(chart.isIndicatorAllowed?.(pluginId))}`
    )
    return null
  }

  forceRecalculate(chart)
  paintInstance(chart, instanceId, style)
  try {
    const params = sanitizeInputs(
      chart.getIndicatorConfig(instanceId)?.params as Record<string, unknown>
    )
    applyLevelsFrom(chart, instanceId, cached.meta, {
      ...plugin.descriptor.defaultConfig,
      ...params
    })
  } catch {
    // ignore
  }
  // TC caps chip numbers at 3 — rewrite legend name with the full input list.
  try {
    const root = (chart as unknown as { container?: HTMLElement }).container
    const host =
      root ??
      (typeof document !== 'undefined'
        ? document.querySelector('.tcw-ind-legend')?.parentElement
        : null)
    if (host) patchPythonLegendLabels(host, chart, byScript)
  } catch {
    // ignore
  }

  try {
    const bars = engineBars(chart)
    const out = chart.getIndicatorOutput(instanceId)
    const got = countPlotHits(out, plotKey)
    const cachedLen = cached.series[plotKey]?.filter((v) => typeof v === 'number').length ?? 0
    const plotCount = Object.keys(cached.series).length
    const liveIds = listLiveInstances(chart, pluginId).join(',')
    const setupIds = (chart.getIndicatorSetup?.() ?? []).map((s) => `${s.id}:${s.instanceId}`).join(',')
    const diag = plugin.lastDiag

    const drawingCount = diag.drawings ?? 0
    if (got.nonNull === 0 && drawingCount === 0) {
      layoutStore.appendLog(
        `[python] 警告: 输出空 (${pluginId}) cachePts=${cachedLen}` +
          ` engineBars=${bars.length} getData=${chart.getData().length}` +
          ` outSeries=${got.seriesLen} keys=${got.keys}` +
          ` diag=${diag.path}/${diag.hits}@${diag.dataLen}` +
          (diag.error ? ` err=${diag.error}` : '') +
          ` live=[${liveIds}] setup=[${setupIds}]`
      )
    } else {
      layoutStore.appendLog(
        `[python] 输出确认 ${pluginId} · plots=${plotCount} · ${plotKey} pts≥${got.nonNull}` +
          (drawingCount ? ` · drawings=${drawingCount}` : '') +
          ` · last=${got.sample} · path=${diag.path} · #${instanceId} · live=[${liveIds}]`
      )
    }
  } catch (error) {
    layoutStore.appendLog(`[python] 输出检查失败: ${String(error)}`)
  }

  return instanceId
}

function scheduleSoftRetry(reason: string, generation: number, delayMs = 1000): void {
  softRetries += 1
  if (softRetries > 20) return
  window.setTimeout(() => {
    if (generation !== runGeneration) return
    void recalculateActivePythonIndicator(reason.startsWith('retry:') ? reason : `retry:${reason}`)
  }, delayMs)
}

/**
 * Debounced entry used by chart data / UI events.
 * `data-update` coalesces to the next animation frame then a short delay (frame throttle).
 */
export function schedulePythonRecalculate(reason: string, delayMs = 250): void {
  if (reason === 'data-update' || reason.startsWith('data-update')) {
    pendingScheduleReason = reason
    if (scheduleRaf) return
    scheduleRaf = window.requestAnimationFrame(() => {
      scheduleRaf = undefined
      const r = pendingScheduleReason || reason
      pendingScheduleReason = null
      if (scheduleTimer) window.clearTimeout(scheduleTimer)
      scheduleTimer = window.setTimeout(() => {
        scheduleTimer = undefined
        void recalculateActivePythonIndicator(r)
      }, Math.min(delayMs, 120))
    })
    return
  }
  if (scheduleTimer) window.clearTimeout(scheduleTimer)
  scheduleTimer = window.setTimeout(() => {
    scheduleTimer = undefined
    void recalculateActivePythonIndicator(reason)
  }, delayMs)
}

/** Detect tip / new-bar incremental window against last cached series. */
function resolveUpdateWindow(
  data: ReturnType<typeof toBars>,
  cached: CachedSeries | undefined
): { fromIndex: number; prevSeries: Record<string, Array<number | null>> } | null {
  if (!cached?.barTimes?.length || !cached.series) return null
  const prior = cached.bars
  if (!prior) return null
  // A tip update can reuse only an unchanged OHLCV prefix.
  for (let i = 0; i < data.length - 1; i++) {
    const a = prior[i], b = data[i]
    if (!a || a.time !== b.time || a.open !== b.open || a.high !== b.high ||
        a.low !== b.low || a.close !== b.close || a.volume !== b.volume) return null
  }
  const times = cached.barTimes
  if (data.length === 0 || times.length === 0) return null
  if (normalizeBarTime(data[0].time) !== normalizeBarTime(times[0])) return null

  // Same length, same last time → tip rewrite of last bar.
  if (
    data.length === times.length &&
    normalizeBarTime(data[data.length - 1].time) === normalizeBarTime(times[times.length - 1])
  ) {
    return { fromIndex: Math.max(0, data.length - 1), prevSeries: cached.series }
  }
  // One new bar appended.
  if (
    data.length === times.length + 1 &&
    normalizeBarTime(data[data.length - 2].time) === normalizeBarTime(times[times.length - 1])
  ) {
    return { fromIndex: data.length - 1, prevSeries: cached.series }
  }
  return null
}

async function recalculateOnePythonIndicator(
  scriptPath: string,
  reason: string,
  generation: number,
  chart: Chart,
  widget: { getSymbol?: () => string; getTimeframe?: () => string } | null
): Promise<void> {
  let data = chart.getData()
  if (!data.length) {
    emptyBarsRetries += 1
    if (emptyBarsRetries <= 3 || emptyBarsRetries % 5 === 0) {
      layoutStore.appendLog(
        `[python] 尚无 K 线，等待 dataUpdate (${emptyBarsRetries}) · ${reason}`
      )
    }
    if (emptyBarsRetries <= 15) {
      window.setTimeout(() => {
        if (generation !== runGeneration) return
        void recalculateActivePythonIndicator(
          reason.startsWith('retry-empty-bars:') ? reason : `retry-empty-bars:${reason}`
        )
      }, 1000)
    }
    return
  }
  emptyBarsRetries = 0
  softRetries = 0

  // Pan/zoom must not hit Python. Duplicate dataUpdate with identical bars → no-op.
  // history-load prepends older bars (no dataUpdate) — fingerprint must change and re-run.
  const { tabId, host } = resolveActiveChart()
  const scope = JSON.stringify([tabId, host?.activeCell?.() ?? 0])
  const relative = toWorkspaceRelative(workspaceStore.workspacePath.value, scriptPath)
  const live = collectInputs(chart, scriptPath)
  const initialInputs = inputsFingerprint(live)
  const market = currentMarket(chart)
  const current = () => generation === runGeneration && resolveActiveChart().chart === chart &&
    currentMarket(chart) === market && enabledIndicatorScripts().includes(scriptPath) &&
    inputsFingerprint(collectInputs(chart, scriptPath)) === initialInputs
  const saved = !Object.keys(live).length && relative ? readScript(relative, scope) : undefined
  let gearInputs = saved ? sanitizeInputs(saved) : live

  // H1: resolve lookback from META (+ merged defaults) before calculate — TV countBack style.
  let revision: string | undefined
  let confirmedBars = false
  let inputs = gearInputs
  let lookback = 0
  let historyShortfall: HistoryShortfall | null = null
  try {
    let metaRes = await window.api.pythonReadMeta({
      scriptPath,
      inputs: gearInputs,
      forceReload: true
    })
    // A script edit can remove parameters or change the allowed range.
    if (saved && metaRes.diagnostics) {
      gearInputs = {}
      metaRes = await window.api.pythonReadMeta({ scriptPath, inputs: {}, forceReload: true })
    }
    revision = metaRes.revision
    confirmedBars = metaRes.meta.confirmedBars === true
    if (metaRes.diagnostics) {
      if (current()) {
        reportScriptError(chart, scriptPath, metaRes.diagnostics)
      }
      return
    } else {
      inputs = { ...metaRes.inputs, ...gearInputs }
      lookback =
        typeof metaRes.lookback === 'number' && Number.isFinite(metaRes.lookback)
          ? Math.max(0, Math.floor(metaRes.lookback))
          : 0
    }
  } catch (error) {
    if (!current()) return
    reportScriptError(chart, scriptPath, { message: '读取指标声明失败: ' + String(error) })
    scheduleSoftRetry(reason, generation, 1500)
    return
  }
  if (!current()) return

  if (lookback > 0 && data.length < lookback) {
    const beforeLen = data.length
    const ensured = await ensureLookbackBars(chart, lookback)
    data = chart.getData()
    historyShortfall = ensured.shortfall
    if (ensured.length > beforeLen) {
      layoutStore.appendLog(
        `[python] H1 补史 lookback=${lookback} · ${beforeLen}→${ensured.length}` +
          ` · pages=${ensured.pages} · ${reason}`
      )
    }
    if (historyShortfall) {
      layoutStore.appendLog(
        `[python] 历史不足 lookback=${historyShortfall.needed}` +
          ` 现有=${historyShortfall.have}（长周期可能不出）· ${reason}`
      )
      layoutStore.setBottomTab('logs')
    }
  }
  if (!current()) return

  const symbol =
    widget?.getSymbol?.() || chart.getSymbol?.() || tabsStore.activeChartSymbol.value || 'UNKNOWN'
  const timeframe = String(
    widget?.getTimeframe?.() ||
      (tabsStore.activeTab.value?.kind === 'chart'
        ? tabsStore.activeTab.value.timeframe
        : null) ||
      '1h'
  )
  const tab = tabsStore.activeTab.value
  if (tab?.kind !== 'chart') return
  const { exchange, product } = tab
  const identity = JSON.stringify([workspaceStore.workspacePath.value, exchange, product, symbol,
    timeframe, inputsFingerprint(inputs), lookback, sourceEpoch, revision])
  if (!data.length) return
  const asOfMs = Date.now()
  const intervals: Record<string, number> = {
    '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000
  }
  const interval = intervals[timeframe] ?? 0
  const closeAt = data[data.length - 1].time + interval
  const pending = confirmedBars && interval > 0 && closeAt > asOfMs
  if (pending && closeAt - asOfMs <= interval) scheduleConfirmation(chart, closeAt)
  const rows = toBars(data)
  const fingerprint = JSON.stringify(rows)
  const fp = `${fingerprint}|${identity}|${pending}`
  const prevFp = getBarFingerprint(chart, scriptPath)
  const forceReasons = new Set([
    'symbol-change',
    'timeframe-change',
    'symbol-prop',
    'timeframe-prop',
    'select-indicator',
    'active-indicator',
    'toggle-indicator',
    'python-running',
    'history-load',
    'editor-save',
    'fs-watch'
  ])
  // params-change is NOT forced: inputs are part of `fp`, so a real gear edit
  // changes the fingerprint; our own updateIndicator(_rev) re-entry is skipped.
  const mustRun = forceReasons.has(reason) || reason.startsWith('retry:')
  if (!mustRun && prevFp === fp) {
    return
  }

  // Exchange timezone when the chart knows it; otherwise UTC (crypto default).
  const anyChart = chart as unknown as {
    getSymbolInfo?: () => { timeZone?: string } | null
  }
  const timezone =
    (typeof anyChart.getSymbolInfo === 'function' && anyChart.getSymbolInfo()?.timeZone) || 'UTC'

  const requestId = nextRequestId()
  const beforeStats = await window.api.pythonGetStats().catch(() => ({ calculateCount: -1 }))

  if (!current()) return
  const prevCached = getSeriesCache(chart, scriptPath, identity)
  const tip =
    reason === 'data-update' || reason.startsWith('data-update')
      ? resolveUpdateWindow(rows, prevCached)
      : null

  try {
    const result = await window.api.pythonCalculate({
      requestId,
      scriptPath,
      bars: rows,
      inputs,
      forceReload: tip ? false : true,
      fromIndex: tip?.fromIndex,
      prevSeries: tip?.prevSeries,
      context: { exchange, product, symbol, timeframe, timezone, asOfMs }
    })

    if (!current()) return
    if (result.diagnostics) {
      reportScriptError(chart, scriptPath, result.diagnostics)
      return
    }

    const seriesKeys = Object.keys(result.series || {})
    if (!seriesKeys.length) {
      layoutStore.appendLog(`[python] 计算成功但无序列 · ${reason}`)
      layoutStore.setBottomTab('logs')
      return
    }

    // Prefer lookback echoed by calculate; re-check shortfall against final bars.
    const effectiveLb =
      typeof result.meta.lookback === 'number' && Number.isFinite(result.meta.lookback)
        ? Math.max(0, Math.floor(result.meta.lookback as number))
        : lookback
    if (effectiveLb > 0 && data.length < effectiveLb) {
      historyShortfall = { needed: effectiveLb, have: data.length }
    } else if (effectiveLb > 0 && data.length >= effectiveLb) {
      historyShortfall = null
    }

    const scriptId = resolveScriptId(result.meta, scriptPath)
    scriptIdByPath.set(scriptPath, scriptId)
    const plotKey = firstPlotKey(result.meta, result.series)
    const values = result.series[plotKey] || []
    const sample = values.filter((v) => typeof v === 'number').slice(-3)
    const cached: CachedSeries = {
      scriptId,
      scriptPath,
      symbol,
      timeframe,
      bars: rows,
      barTimes: rows.map((b) => b.time),
      series: result.series,
      ...(Array.isArray(result.palette) ? { palette: result.palette.filter((c) => typeof c === 'string') } : {}),
      ...(Array.isArray(result.drawings) ? { drawings: result.drawings } : {}),
      overrides: gearInputs,
      meta: result.meta,
      updatedAt: Date.now()
    }
    setSeriesCache(chart, identity, cached)
    setBarFingerprint(chart, scriptPath, fp)
    const instanceId = applyToChart(chart, cached, plotKey, historyShortfall)
    if (instanceId) {
      if (!completed.has(chart)) completed.set(chart, new Map())
      completed.get(chart)!.set(scriptId, { cached, inputs, revision, exchange, product, lookback: effectiveLb, epoch: sourceEpoch })
      failures.get(chart)?.delete(scriptPath)
      if (relative) {
        const specs = result.meta.inputs as Record<string, { default?: unknown }> | undefined
        const overrides = Object.fromEntries(Object.entries(gearInputs)
          .filter(([name, value]) => specs?.[name] && specs[name].default !== value))
        if (saved || Object.keys(live).length) rememberScript(relative, scope, overrides)
      }
    }

    const after = result.calculateCount ?? (await window.api.pythonGetStats()).calculateCount
    const inputSummary = Object.keys(inputs).length
      ? Object.entries(inputs)
          .map(([k, v]) => `${k}=${String(v)}`)
          .join(',')
      : 'defaults'
    layoutStore.appendLog(
      `[python] 已上图 ${scriptId}.${plotKey}` +
        (instanceId ? ` #${instanceId}` : ' (无实例)') +
        ` · bars=${data.length} · lookback=${effectiveLb}` +
        (historyShortfall ? ` · 历史不足` : '') +
        ` · pts=${sample.length ? sample.join(',') : 'none'} · calc#${after}` +
        (beforeStats.calculateCount >= 0 ? ` (was ${beforeStats.calculateCount})` : '') +
        ` · inputs{${inputSummary}} · ${reason}`
    )
  } catch (error) {
    if (!current()) return
    reportScriptError(chart, scriptPath, { message: '请求失败: ' + String(error) })
    layoutStore.setBottomTab('logs')
    scheduleSoftRetry(reason, generation, 1500)
  }
}

export async function recalculateActivePythonIndicator(reason: string): Promise<void> {
  // Keep the current calculation live during a steady stream of quotes.
  // Only the most recent queued refresh needs to read the latest chart.
  const queued = ++queuedRefresh
  if (inFlight) {
    if (!reason.startsWith('data-update')) runGeneration++
    await inFlight
    if (queued !== queuedRefresh) return
  }
  const generation = ++runGeneration

  const run = (async () => {
    const scripts = enabledIndicatorScripts()
    if (!scripts.length) {
      layoutStore.appendLog(`[python] 跳过重算（无启用指标）· ${reason}`)
      return
    }
    if (workspaceStore.state.pythonStatus !== 'running') {
      layoutStore.appendLog(
        `[python] 跳过重算（进程未运行: ${workspaceStore.state.pythonStatus}）· ${reason}`
      )
      scheduleSoftRetry(reason, generation, 1200)
      return
    }

    const { tabId, host, widget, chart } = resolveActiveChart()
    if (!chart) {
      layoutStore.appendLog(
        `[python] 跳过重算（无活动图表 tab=${tabId ?? 'null'} host=${host ? 'yes' : 'no'}）· ${reason}`
      )
      if (host) scheduleSoftRetry(reason, generation, 1200)
      return
    }

    for (const scriptPath of scripts) {
      if (generation !== runGeneration) return
      await recalculateOnePythonIndicator(scriptPath, reason, generation, chart, widget)
    }
  })()

  inFlight = run
  try { await run } finally {
    if (inFlight === run) inFlight = null
  }
}

/** For P1 acceptance: pan/zoom must not bump Python calculateCount. */
export async function readPythonCalculateCount(): Promise<number> {
  const stats = await window.api.pythonGetStats()
  return stats.calculateCount
}

export function indicatorScriptId(path: string): string {
  return scriptIdByPath.get(path) ?? stemScriptId(path)
}

/** Live Python bridge plugins for a chart (legend label patching). */
export function getLivePythonPlugins(chart: Chart): Map<string, PythonBridgeIndicator> | undefined {
  return livePlugins.get(chart)
}

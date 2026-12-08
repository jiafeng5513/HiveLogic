import type { Chart, OHLCBar } from '@tradecanvas/chart'
import { layoutStore } from '../stores/layout'
import { tabsStore } from '../stores/tabs'
import { workspaceStore } from '../stores/workspace'
import { chartHosts } from '../stores/chartHosts'
import { bridgeFromCache, type PythonBridgeIndicator } from './bridgeIndicator'
import { setSeriesCache, type CachedSeries } from './seriesCache'

let requestSeq = 0
let runGeneration = 0
let inFlight: Promise<void> | null = null
let emptyBarsRetries = 0
let softRetries = 0
let scheduleTimer: number | undefined
/** One live bridge plugin per chart+scriptId so setSeries mutates the active instance. */
const livePlugins = new WeakMap<Chart, Map<string, PythonBridgeIndicator>>()
/** Last bar fingerprint we sent to Python per chart — skip recalc on pan/zoom / duplicate dataUpdate. */
const barFingerprints = new WeakMap<Chart, string>()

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

function resolveScriptId(meta: Record<string, unknown>, scriptPath: string): string {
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

function barsFingerprint(data: OHLCBar[]): string {
  if (!data.length) return '0'
  const first = data[0]
  const last = data[data.length - 1]
  return `${data.length}:${first.time}:${last.time}:${last.close}:${last.volume ?? 0}`
}

/**
 * Real engine instances only.
 * `getIndicatorSetup()` also returns layout `unrestoredIndicators` ghosts — do not remove/count those.
 */
function listLiveInstances(chart: Chart, pluginId: string): string[] {
  const anyChart = chart as Chart & {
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
  const anyChart = chart as Chart & {
    unrestoredIndicators?: Array<{ id?: string; instanceId?: string }>
  }
  const list = anyChart.unrestoredIndicators
  if (!Array.isArray(list) || list.length === 0) return
  anyChart.unrestoredIndicators = list.filter((item) => item?.id !== pluginId)
}

function paintInstance(chart: Chart, instanceId: string): void {
  try {
    chart.updateIndicatorStyle(instanceId, {
      colors: ['#f0c14a'],
      lineWidths: [2],
      opacity: 1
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

function ensureCanaryEma(chart: Chart): void {
  try {
    const live = listLiveInstances(chart, 'ema')
    if (live.length > 0) return
    const id = chart.addIndicator('ema' as never, { period: 20 } as never)
    if (id) {
      chart.updateIndicatorStyle(id, { colors: ['#3794ff'], lineWidths: [1] })
      layoutStore.appendLog(`[python] 对照线: 已添加内置 EMA(20) #${id}`)
    } else {
      layoutStore.appendLog('[python] 对照线: addIndicator(ema) 返回 null')
    }
  } catch (error) {
    layoutStore.appendLog(`[python] 对照线失败: ${String(error)}`)
  }
}

/** Bars the engine actually feeds into calculate. */
function engineBars(chart: Chart): OHLCBar[] {
  const anyChart = chart as Chart & { indicatorBars?: () => OHLCBar[] }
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

/** Ask the engine to recompute with the bars it uses for indicators (not a one-off getData snapshot). */
function forceRecalculate(chart: Chart): void {
  const bars = engineBars(chart)
  const anyChart = chart as Chart & {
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

function applyToChart(chart: Chart, cached: CachedSeries, plotKey: string): string | null {
  const pluginId = cached.scriptId
  let byScript = livePlugins.get(chart)
  if (!byScript) {
    byScript = new Map()
    livePlugins.set(chart, byScript)
  }

  let plugin = byScript.get(pluginId)
  if (!plugin) {
    plugin = bridgeFromCache(cached, plotKey)
    byScript.set(pluginId, plugin)
  } else {
    plugin.setSeries(cached.barTimes, cached.series[plotKey] ?? [])
  }

  try {
    chart.registerIndicator(plugin)
  } catch (error) {
    layoutStore.appendLog(`注册桥接指标失败: ${String(error)}`)
    return null
  }

  dropUnrestoredGhosts(chart, pluginId)
  ensureCanaryEma(chart)

  // Keep a single live instance: update in place (no remove+readd — that races with layout ghosts / pan).
  const existing = listLiveInstances(chart, pluginId)
  let instanceId: string | null = existing[0] ?? null

  for (const extra of existing.slice(1)) {
    try {
      chart.removeIndicator(extra)
    } catch {
      // ignore
    }
  }

  try {
    if (instanceId) {
      try {
        chart.replaceIndicator(plugin)
      } catch {
        // first generations may not need replace
      }
      chart.updateIndicator(instanceId, { _rev: plugin.getRevision() })
    } else {
      instanceId = chart.addIndicator(pluginId as never, { _rev: plugin.getRevision() } as never)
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
  paintInstance(chart, instanceId)

  try {
    const bars = engineBars(chart)
    const out = chart.getIndicatorOutput(instanceId)
    const got = countPlotHits(out, plotKey)
    const cachedLen = cached.series[plotKey]?.filter((v) => typeof v === 'number').length ?? 0
    const liveIds = listLiveInstances(chart, pluginId).join(',')
    const setupIds = (chart.getIndicatorSetup?.() ?? []).map((s) => `${s.id}:${s.instanceId}`).join(',')
    const diag = plugin.lastDiag

    if (got.nonNull === 0) {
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
        `[python] 输出确认 ${pluginId}.${plotKey} · pts≥${got.nonNull} · last=${got.sample}` +
          ` · path=${diag.path} · #${instanceId} · live=[${liveIds}]`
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
    void recalculateActivePythonIndicator(`retry:${reason}`)
  }, delayMs)
}

/** Debounced entry used by chart data / UI events. */
export function schedulePythonRecalculate(reason: string, delayMs = 250): void {
  if (scheduleTimer) window.clearTimeout(scheduleTimer)
  scheduleTimer = window.setTimeout(() => {
    scheduleTimer = undefined
    void recalculateActivePythonIndicator(reason)
  }, delayMs)
}

export async function recalculateActivePythonIndicator(reason: string): Promise<void> {
  if (inFlight) {
    await inFlight
  }

  const generation = ++runGeneration
  const run = (async () => {
    const scriptPath = workspaceStore.state.activeIndicatorPath
    if (!scriptPath) {
      layoutStore.appendLog(`[python] 跳过重算（无活动脚本）· ${reason}`)
      return
    }
    if (workspaceStore.state.pythonStatus !== 'running') {
      layoutStore.appendLog(
        `[python] 跳过重算（进程未运行: ${workspaceStore.state.pythonStatus}）· ${reason}`
      )
      scheduleSoftRetry(reason, generation, 1200)
      return
    }

    const tabId = tabsStore.state.activeTabId
    const host = tabId ? chartHosts.get(tabId) : undefined
    const widget = host?.getActiveWidget?.() ?? null
    const chart = host?.getActiveChart?.() ?? widget?.getChart?.() ?? null
    if (!chart) {
      layoutStore.appendLog(
        `[python] 跳过重算（无活动图表 tab=${tabId ?? 'null'} host=${host ? 'yes' : 'no'}）· ${reason}`
      )
      scheduleSoftRetry(reason, generation, 1200)
      return
    }

    const data = chart.getData()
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
          void recalculateActivePythonIndicator(`retry-empty-bars:${reason}`)
        }, 1000)
      }
      return
    }
    emptyBarsRetries = 0
    softRetries = 0

    // Pan/zoom must not hit Python. Duplicate dataUpdate with identical bars → no-op.
    // history-load prepends older bars (no dataUpdate) — fingerprint must change and re-run.
    const fp = barsFingerprint(data)
    const prevFp = barFingerprints.get(chart)
    const forceReasons = new Set([
      'symbol-change',
      'timeframe-change',
      'symbol-prop',
      'timeframe-prop',
      'select-indicator',
      'active-indicator',
      'python-running',
      'history-load'
    ])
    const mustRun = forceReasons.has(reason) || reason.startsWith('retry:')
    if (!mustRun && prevFp === fp) {
      return
    }

    const symbol =
      widget?.getSymbol?.() || chart.getSymbol?.() || tabsStore.activeChartSymbol.value || 'UNKNOWN'
    const timeframe = String(
      widget?.getTimeframe?.() ||
        (tabsStore.activeTab.value?.kind === 'chart'
          ? tabsStore.activeTab.value.timeframe
          : null) ||
        '1h'
    )

    const requestId = nextRequestId()
    const beforeStats = await window.api.pythonGetStats().catch(() => ({ calculateCount: -1 }))

    try {
      const result = await window.api.pythonCalculate({
        requestId,
        scriptPath,
        bars: toBars(data),
        inputs: {},
        forceReload: true
      })

      if (result.diagnostics) {
        const loc =
          result.diagnostics.line != null
            ? `:${result.diagnostics.line}`
            : result.diagnostics.file
              ? ''
              : ''
        const file = result.diagnostics.file || scriptPath
        layoutStore.appendLog(`[python] 计算失败 ${file}${loc}: ${result.diagnostics.message}`)
        layoutStore.setBottomTab('logs')
        return
      }

      const seriesKeys = Object.keys(result.series || {})
      if (!seriesKeys.length) {
        layoutStore.appendLog(`[python] 计算成功但无序列 · ${reason}`)
        layoutStore.setBottomTab('logs')
        return
      }

      const scriptId = resolveScriptId(result.meta, scriptPath)
      const plotKey = firstPlotKey(result.meta, result.series)
      const values = result.series[plotKey] || []
      const sample = values.filter((v) => typeof v === 'number').slice(-3)
      const cached: CachedSeries = {
        scriptId,
        scriptPath,
        symbol,
        timeframe,
        barTimes: data.map((b) => b.time),
        series: result.series,
        meta: result.meta,
        updatedAt: Date.now()
      }
      setSeriesCache(cached)
      barFingerprints.set(chart, fp)
      const instanceId = applyToChart(chart, cached, plotKey)

      const after = result.calculateCount ?? (await window.api.pythonGetStats()).calculateCount
      layoutStore.appendLog(
        `[python] 已上图 ${scriptId}.${plotKey}` +
          (instanceId ? ` #${instanceId}` : ' (无实例)') +
          ` · bars=${data.length} · pts=${sample.length ? sample.join(',') : 'none'} · calc#${after}` +
          (beforeStats.calculateCount >= 0 ? ` (was ${beforeStats.calculateCount})` : '') +
          ` · ${reason}`
      )
    } catch (error) {
      layoutStore.appendLog(`[python] 请求失败: ${String(error)}`)
      layoutStore.setBottomTab('logs')
      scheduleSoftRetry(reason, generation, 1500)
    }
  })()

  inFlight = run.finally(() => {
    if (inFlight === run) inFlight = null
  })
  await inFlight
}

/** For P1 acceptance: pan/zoom must not bump Python calculateCount. */
export async function readPythonCalculateCount(): Promise<number> {
  const stats = await window.api.pythonGetStats()
  return stats.calculateCount
}

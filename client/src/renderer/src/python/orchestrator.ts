import type { Chart, OHLCBar } from '@tradecanvas/chart'
import { layoutStore } from '../stores/layout'
import { tabsStore } from '../stores/tabs'
import { workspaceStore } from '../stores/workspace'
import { chartHosts } from '../stores/chartHosts'
import { bridgeFromCache } from './bridgeIndicator'
import { setSeriesCache, type CachedSeries } from './seriesCache'

let requestSeq = 0
let inFlight: Promise<void> | null = null
let emptyBarsRetries = 0
const attached = new WeakSet<Chart>()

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

function applyToChart(chart: Chart, cached: CachedSeries, plotKey: string): void {
  const plugin = bridgeFromCache(cached, plotKey)
  try {
    if (attached.has(chart)) {
      chart.replaceIndicator(plugin)
    } else {
      chart.registerIndicator(plugin)
      chart.addIndicator(plugin.descriptor.id)
      attached.add(chart)
    }
  } catch (error) {
    // First replace before add can fail; fall back to register+add.
    try {
      chart.registerIndicator(plugin)
      chart.addIndicator(plugin.descriptor.id)
      attached.add(chart)
    } catch (inner) {
      layoutStore.appendLog(`上图失败: ${String(inner || error)}`)
    }
  }
}

export async function recalculateActivePythonIndicator(reason: string): Promise<void> {
  if (inFlight) {
    await inFlight
  }

  const run = (async () => {
    const scriptPath = workspaceStore.state.activeIndicatorPath
    if (!scriptPath) {
      layoutStore.appendLog(`[python] 跳过重算（无活动脚本）· ${reason}`)
      return
    }
    if (workspaceStore.state.pythonStatus !== 'running') {
      layoutStore.appendLog(`[python] 跳过重算（进程未运行）· ${reason}`)
      return
    }

    const tabId = tabsStore.state.activeTabId
    const host = tabId ? chartHosts.get(tabId) : undefined
    const widget = host?.getActiveWidget?.() ?? null
    const chart = host?.getActiveChart?.() ?? widget?.getChart?.() ?? null
    if (!chart) {
      layoutStore.appendLog(`[python] 跳过重算（无活动图表）· ${reason}`)
      return
    }

    const data = chart.getData()
    if (!data.length) {
      emptyBarsRetries += 1
      layoutStore.appendLog(
        `[python] 尚无 K 线，稍后重试 (${emptyBarsRetries}/8) · ${reason}`
      )
      if (emptyBarsRetries <= 8) {
        window.setTimeout(() => {
          void recalculateActivePythonIndicator(`retry-empty-bars:${reason}`)
        }, 1000)
      }
      return
    }
    emptyBarsRetries = 0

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

      const scriptId = resolveScriptId(result.meta, scriptPath)
      const plotKey = firstPlotKey(result.meta, result.series)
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
      applyToChart(chart, cached, plotKey)

      const after = result.calculateCount ?? (await window.api.pythonGetStats()).calculateCount
      layoutStore.appendLog(
        `[python] 已上图 ${scriptId}.${plotKey} · bars=${data.length} · calc#${after}` +
          (beforeStats.calculateCount >= 0 ? ` (was ${beforeStats.calculateCount})` : '') +
          ` · ${reason}`
      )
    } catch (error) {
      layoutStore.appendLog(`[python] 请求失败: ${String(error)}`)
      layoutStore.setBottomTab('logs')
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

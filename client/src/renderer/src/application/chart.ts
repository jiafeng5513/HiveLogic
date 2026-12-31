import type { Chart, OHLCBar } from '@tradecanvas/chart'
import type { ChartTab } from '../stores/tabs'
import type { ChartHostApi } from '../stores/chartHosts'
import { normalizeBarTime } from '../python/seriesCache'

// A tab's symbol follows focus. For a grid, always consult the requested widget.
export function cellMarket(tab: ChartTab, host: ChartHostApi | undefined, cell: number) {
  const widget = host?.widgetAt?.(cell) ?? (cell === (host?.activeCell?.() ?? 0) ? host?.getActiveWidget?.() : null)
  const symbol = widget?.getSymbol() || host?.getActiveChart?.()?.getSymbol() || tab.symbol
  return { exchange: tab.exchange, product: tab.product, symbol, timeframe: String(widget?.getTimeframe() || tab.timeframe) }
}

export function copyBar(b: OHLCBar) {
  const { open, high, low, close, volume } = b
  return { time: normalizeBarTime(b.time), open, high, low, close, volume }
}

export function isClosed(time: number, intervalMs: number, asOfMs: number) {
  return time + intervalMs <= asOfMs
}

export function chartBar(chart: Chart, timeMs: number) {
  return chart.getData().find(bar => normalizeBarTime(bar.time) === timeMs)
}

export function visibleRange(chart: Chart) {
  const range = chart.getVisibleTimeRange()
  return range ? { from: normalizeBarTime(range.from), to: normalizeBarTime(range.to) } : null
}

// TradeCanvas clamps unknown times to a neighbour. Resolve every target before moving.
export function revealBars(chart: Chart, times: number[]): boolean {
  const data = chart.getData()
  const indexes = times.map(time => data.findIndex(bar => normalizeBarTime(bar.time) === time))
  if (!indexes.length || indexes.includes(-1)) return false
  const i0 = Math.min(...indexes)
  const i1 = Math.max(...indexes)
  const visible = visibleRange(chart)
  const from = visible ? data.findIndex(bar => normalizeBarTime(bar.time) === visible.from) : -1
  const to = visible ? data.findIndex(bar => normalizeBarTime(bar.time) === visible.to) : -1
  const room = from >= 0 && to >= 0 ? Math.abs(to - from) + 1 : 0
  if (room > 0 && i1 - i0 + 3 > room && typeof chart.setVisibleRange === 'function') {
    const pad = Math.max(2, Math.ceil((i1 - i0 + 1) * 0.25))
    chart.setVisibleRange(data[Math.max(0, i0 - pad)].time, data[Math.min(data.length - 1, i1 + pad)].time)
  } else {
    chart.goToTime(data[Math.round((i0 + i1) / 2)].time)
  }
  return true
}

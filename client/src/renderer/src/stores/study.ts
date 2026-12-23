import { ref, shallowRef } from 'vue'
import type { StrategyDescription, StudyProgress, StrategyValues } from '@shared/ipc'

import { chartHosts } from './chartHosts'
import { tabsStore, type ChartTab } from './tabs'
import { workspaceStore } from './workspace'

export const studyRequest = ref<{ strategy: string; configureOnly?: boolean }>()
export function requestStudy(strategy: string, configureOnly = false) {
  studyRequest.value = { strategy, configureOnly }
}
export type StudyInputs = {
  values: StrategyValues
  local: boolean
  count: number
  offset: number
  mode: 'full' | 'amount' | 'percent'
  amount: number
  percent: number
  initialCash: number
  feePercent: number
  slipPercent: number
}

// The selected report owns the draft and job. A dock can detach at any time.
export type StudyConfig = {
  strategy: string
  draft: StudyInputs
  schema?: StrategyDescription
  warmup: number
  busy: boolean
  status: string
  progress?: StudyProgress
  error: string
  previous: boolean
  run: () => void
  cancel: () => void
}
export const activeConfig = shallowRef<StudyConfig>()

export type StudySource = Pick<ChartTab, 'exchange' | 'product' | 'symbol' | 'timeframe'> & {
  workspace: string
  tabId: string
  cell: number
}

export function sourceKey(s: StudySource) {
  return JSON.stringify([s.workspace, s.tabId, s.cell, s.exchange, s.product, s.symbol, s.timeframe])
}

export function activeSource(): StudySource | undefined {
  const tab = tabsStore.activeTab.value
  if (tab?.kind !== 'chart') return
  const host = chartHosts.get(tab.id)
  const widget = host?.getActiveWidget?.()
  const { symbol, timeframe, product, exchange } = tab
  return {
    workspace: workspaceStore.workspacePath.value, tabId: tab.id, cell: host?.activeCell?.() ?? 0,
    symbol: widget?.getSymbol() || host?.getActiveChart?.()?.getSymbol() || symbol,
    timeframe: String(widget?.getTimeframe() || timeframe), product, exchange
  }
}

// Never overwrite a different market in a reused cell to reveal a frozen result.
export function returnToSource(source: StudySource): StudySource {
  const tab = tabsStore.chartTabs.value.find(t => t.id === source.tabId)
  const host = chartHosts.get(source.tabId)
  const widget = host?.widgetAt?.(source.cell)
  const sameCell = widget
    ? widget.getSymbol() === source.symbol && String(widget.getTimeframe()) === source.timeframe
    : source.cell === 0 && !host?.widgetAt && tab?.symbol === source.symbol && tab.timeframe === source.timeframe
  if (tab && tab.exchange === source.exchange && tab.product === source.product && sameCell) {
    tabsStore.setActive(tab.id)
    host?.activateCell?.(source.cell)
    return source
  }
  const { exchange, product, symbol, timeframe } = source
  const tabId = tabsStore.openChartTab(symbol, { exchange, product, timeframe, forceNew: true })
  return { ...source, tabId, cell: 0 }
}

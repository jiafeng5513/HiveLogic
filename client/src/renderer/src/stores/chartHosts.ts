import { shallowReactive } from 'vue'
import type { Chart } from '@tradecanvas/chart'
import type { ChartWidget, GridLayout } from '@tradecanvas/chart/widget'

export type ChartHostApi = {
  kind: 'grid' | 'single'
  feedState?: (index: number) => 'loading' | 'error' | 'empty'
  hasCurrentBars?: (index: number) => boolean
  cellCount?: () => number
  activeCell?: () => number
  activateCell?: (index: number) => void
  widgetAt?: (index: number) => ChartWidget | null
  setLayout?: (layout: GridLayout) => void
  getLayout?: () => GridLayout | null
  getActiveWidget?: () => ChartWidget | null
  getActiveChart?: () => Chart | null
}

const hosts = shallowReactive(new Map<string, ChartHostApi>())

export const chartHosts = {
  register(tabId: string, api: ChartHostApi): void {
    hosts.set(tabId, api)
  },
  unregister(tabId: string): void {
    hosts.delete(tabId)
  },
  get(tabId: string): ChartHostApi | undefined {
    return hosts.get(tabId)
  }
}

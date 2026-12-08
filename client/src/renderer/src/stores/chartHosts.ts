import type { Chart } from '@tradecanvas/chart'
import type { ChartWidget, GridLayout } from '@tradecanvas/chart/widget'

export type ChartHostApi = {
  kind: 'grid' | 'single'
  setLayout?: (layout: GridLayout) => void
  getLayout?: () => GridLayout | null
  getActiveWidget?: () => ChartWidget | null
  getActiveChart?: () => Chart | null
}

const hosts = new Map<string, ChartHostApi>()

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

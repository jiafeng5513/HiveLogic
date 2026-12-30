<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { BinanceAdapter, type TimeFrame } from '@tradecanvas/chart'
import { binanceAdapterEndpoints, ensureBinanceSpotEndpoints } from '../market/types'
import { ChartWidget } from '@tradecanvas/chart/widget'
import { applyHivelogicTcwChrome, HIVELOGIC_DARK_THEME } from '../market/chartTheme'
import { registerWidgetLocales } from '@tradecanvas/chart/widget/locales'
import { chartStore, type Timeframe } from '../stores/chart'
import { tabsStore } from '../stores/tabs'
import { layoutStore } from '../stores/layout'
import { workspaceLayoutStorage } from '../utils/workspaceLayoutStorage'

registerWidgetLocales()

const props = defineProps<{
  tabId: string
  symbol: string
  timeframe: string
  layoutId?: string
  active: boolean
}>()

const host = ref<HTMLDivElement | null>(null)
const widgetRef = shallowRef<ChartWidget | null>(null)
let syncingFromWidget = false
let freshnessTimer: number | undefined
let layoutSyncTimer: number | undefined
let pendingOpenLayoutId: string | undefined

const KNOWN_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d']

function isKnownTimeframe(tf: string): tf is Timeframe {
  return (KNOWN_TIMEFRAMES as string[]).includes(tf)
}

function syncLayoutIdFromSession(): void {
  const session = widgetRef.value?.getLayoutSession()
  if (!session) return
  const currentId = session.current()?.id
  tabsStore.updateChartLayoutId(props.tabId, currentId)
}

async function openNamedLayout(layoutId: string): Promise<void> {
  const session = widgetRef.value?.getLayoutSession()
  if (!session) return
  try {
    const ok = await session.open(layoutId)
    if (ok) {
      tabsStore.updateChartLayoutId(props.tabId, layoutId)
      layoutStore.appendLog(`[${props.tabId}] 已打开布局 ${layoutId}`)
    } else {
      layoutStore.appendLog(`[${props.tabId}] 打开布局失败：未找到 ${layoutId}`)
    }
  } catch (error) {
    layoutStore.appendLog(`[${props.tabId}] 打开布局失败: ${String(error)}`)
  }
}

function createWidget(): void {
  if (!host.value) return
  widgetRef.value?.destroy()
  widgetRef.value = null
  pendingOpenLayoutId = props.layoutId

  const widget = new ChartWidget(host.value, {
    symbol: props.symbol,
    timeframe: (props.timeframe || '1h') as TimeFrame,
    theme: HIVELOGIC_DARK_THEME,
    locale: 'zh',
    adapter: new BinanceAdapter(binanceAdapterEndpoints('spot')),
    // H1: page size only (Binance ≤1000/request). Long lookback pages via loadMoreHistory.
    historyLimit: 1000,
    historyPageSize: 1000,
    toolbar: true,
    drawingTools: true,
    statusBar: true,
    rangeBar: true,
    settings: true,
    objectTree: true,
    alerts: true,
    layouts: {
      storage: workspaceLayoutStorage,
      autoSave: true,
      openLast: false
    },
    customTimeframes: true,
    intervalTyping: true,
    indicatorLegend: true,
    fullscreen: true,
    trading: false,
    // L1: shell LeftSidebar owns watchlist; disable TC duplicate panel.
    watchlist: false,
    persistLayouts: {
      keyPrefix: `tcw:layout:${props.tabId}:`
    },
    timeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
    symbols: chartStore.watchlistSymbols(),
    features: {
      accountPanel: false,
      orderTicket: false,
      tradeButtons: false,
      bracketOrders: false,
      depthLadder: false,
      tape: false,
      'toolbar.trade': false,
      // Show indicator params in the chip label; hide live plot prices.
      'indicatorLegend.values': false
    },
    onSymbolChange: (symbol) => {
      syncingFromWidget = true
      tabsStore.updateChartSymbol(props.tabId, symbol)
      chartStore.setSymbol(symbol)
      if (props.active) {
        chartStore.setFeedStatus('live')
        chartStore.setLastBarTime(Date.now())
      }
      layoutStore.appendLog(`[${props.tabId}] 品种 ${symbol}`)
      syncingFromWidget = false
    },
    onTimeframeChange: (tf) => {
      syncingFromWidget = true
      tabsStore.updateChartTimeframe(props.tabId, tf)
      if (isKnownTimeframe(tf)) chartStore.setTimeframe(tf)
      if (props.active) {
        chartStore.setFeedStatus('live')
        chartStore.setLastBarTime(Date.now())
      }
      layoutStore.appendLog(`[${props.tabId}] 周期 ${tf}`)
      syncingFromWidget = false
    },
    onReady: (chart) => {
      if (props.active) {
        chartStore.setFeedStatus('live')
        chartStore.setLastBarTime(Date.now())
      }
      // Skip default indicators when a named layout will restore its own stack.
      if (!pendingOpenLayoutId) {
        for (const ind of chartStore.state.indicators) {
          try {
            chart.addIndicator(ind.id as 'ema', ind.params as { period: number }, ind.position)
          } catch (error) {
            layoutStore.appendLog(`指标加载失败 ${ind.id}: ${String(error)}`)
          }
        }
      }
      layoutStore.appendLog(`ChartWidget 就绪 ${props.symbol}`)
      requestAnimationFrame(() => {
        const root = host.value?.querySelector('.tcw-root') as HTMLElement | null
        if (root) applyHivelogicTcwChrome(root)
        window.dispatchEvent(new Event('resize'))
      })
      if (pendingOpenLayoutId) {
        const id = pendingOpenLayoutId
        pendingOpenLayoutId = undefined
        void openNamedLayout(id)
      } else {
        syncLayoutIdFromSession()
      }
    }
  })

  widgetRef.value = widget
  requestAnimationFrame(() => {
    const root = host.value?.querySelector('.tcw-root') as HTMLElement | null
    if (root) applyHivelogicTcwChrome(root)
  })
}

onMounted(() => {
  void ensureBinanceSpotEndpoints().finally(() => createWidget())
  freshnessTimer = window.setInterval(() => {
    if (props.active && chartStore.state.feedStatus === 'live') {
      chartStore.setLastBarTime(Date.now())
    }
  }, 5000)
  layoutSyncTimer = window.setInterval(() => {
    syncLayoutIdFromSession()
  }, 1000)
})

watch(
  () => props.symbol,
  (symbol) => {
    if (syncingFromWidget || !widgetRef.value) return
    void widgetRef.value.setSymbol(symbol)
  }
)

watch(
  () => props.timeframe,
  (timeframe) => {
    if (syncingFromWidget || !widgetRef.value) return
    void widgetRef.value.setTimeframe(timeframe as TimeFrame)
  }
)

watch(
  () => props.layoutId,
  (layoutId, prev) => {
    if (!layoutId || layoutId === prev || !widgetRef.value) return
    // External clone / tab restore may set layoutId after mount.
    void openNamedLayout(layoutId)
  }
)

watch(
  () => props.active,
  (active) => {
    if (!active) return
    chartStore.setFeedStatus('live')
    chartStore.setLastBarTime(Date.now())
    requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'))
    })
  }
)

onBeforeUnmount(() => {
  if (freshnessTimer) window.clearInterval(freshnessTimer)
  if (layoutSyncTimer) window.clearInterval(layoutSyncTimer)
  widgetRef.value?.destroy()
  widgetRef.value = null
})
</script>

<template>
  <section class="chart-panel">
    <div ref="host" class="chart-host" />
  </section>
</template>

<style scoped>
.chart-panel,
.chart-host {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--bg-app);
}

.chart-host {
  position: relative;
  overflow: hidden;
}

.chart-host :deep(.tcw-root) {
  width: 100%;
  height: 100%;
}
</style>

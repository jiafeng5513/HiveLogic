<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { BinanceAdapter, type TimeFrame } from '@tradecanvas/chart'
import { ChartWidget } from '@tradecanvas/chart/widget'
import { registerWidgetLocales } from '@tradecanvas/chart/widget/locales'
import { chartStore, type Timeframe } from '../stores/chart'
import { layoutStore } from '../stores/layout'

registerWidgetLocales()

const host = ref<HTMLDivElement | null>(null)
const widgetRef = shallowRef<ChartWidget | null>(null)
let syncingFromWidget = false
let freshnessTimer: number | undefined

const KNOWN_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d']

function isKnownTimeframe(tf: string): tf is Timeframe {
  return (KNOWN_TIMEFRAMES as string[]).includes(tf)
}

function createWidget(): void {
  if (!host.value) return
  widgetRef.value?.destroy()
  widgetRef.value = null

  const widget = new ChartWidget(host.value, {
    symbol: chartStore.state.symbol,
    timeframe: chartStore.state.timeframe,
    theme: 'dark',
    locale: 'zh',
    adapter: new BinanceAdapter(),
    historyLimit: 500,
    toolbar: true,
    drawingTools: true,
    statusBar: true,
    rangeBar: true,
    settings: true,
    objectTree: true,
    alerts: true,
    layouts: true,
    customTimeframes: true,
    intervalTyping: true,
    indicatorLegend: true,
    fullscreen: true,
    trading: false,
    watchlist: true,
    persistLayouts: true,
    timeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
    symbols: [...chartStore.state.watchlist],
    features: {
      accountPanel: false,
      orderTicket: false,
      tradeButtons: false,
      bracketOrders: false,
      depthLadder: false,
      tape: false,
      'toolbar.trade': false
    },
    onSymbolChange: (symbol) => {
      syncingFromWidget = true
      chartStore.setSymbol(symbol)
      chartStore.setFeedStatus('live')
      chartStore.setLastBarTime(Date.now())
      layoutStore.appendLog(`品种切换 ${symbol}`)
      syncingFromWidget = false
    },
    onTimeframeChange: (tf) => {
      syncingFromWidget = true
      if (isKnownTimeframe(tf)) chartStore.setTimeframe(tf)
      chartStore.setFeedStatus('live')
      chartStore.setLastBarTime(Date.now())
      layoutStore.appendLog(`周期切换 ${tf}`)
      syncingFromWidget = false
    },
    onReady: (chart) => {
      chartStore.setFeedStatus('live')
      chartStore.setLastBarTime(Date.now())
      for (const ind of chartStore.state.indicators) {
        try {
          chart.addIndicator(ind.id as 'ema', ind.params as { period: number }, ind.position)
        } catch (error) {
          layoutStore.appendLog(`指标加载失败 ${ind.id}: ${String(error)}`)
        }
      }
      layoutStore.appendLog(`ChartWidget 就绪 ${chartStore.state.symbol} ${chartStore.state.timeframe}`)
    }
  })

  widgetRef.value = widget
}

onMounted(() => {
  createWidget()
  freshnessTimer = window.setInterval(() => {
    if (chartStore.state.feedStatus === 'live') chartStore.setLastBarTime(Date.now())
  }, 5000)
})

watch(
  () => chartStore.state.symbol,
  (symbol) => {
    if (syncingFromWidget || !widgetRef.value) return
    void widgetRef.value.setSymbol(symbol)
  }
)

watch(
  () => chartStore.state.timeframe,
  (timeframe) => {
    if (syncingFromWidget || !widgetRef.value) return
    void widgetRef.value.setTimeframe(timeframe as TimeFrame)
  }
)

onBeforeUnmount(() => {
  if (freshnessTimer) window.clearInterval(freshnessTimer)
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
  background: #0f0f0f;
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

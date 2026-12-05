<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { BinanceAdapter, type TimeFrame } from '@tradecanvas/chart'
import {
  ChartWidgetGrid,
  GRID_SHAPES,
  type GridLayout,
  type ChartWidget
} from '@tradecanvas/chart/widget'
import { registerWidgetLocales } from '@tradecanvas/chart/widget/locales'
import { chartStore, type Timeframe } from '../stores/chart'
import { tabsStore } from '../stores/tabs'
import { layoutStore } from '../stores/layout'
import { layoutsStore } from '../stores/layouts'
import { chartHosts } from '../stores/chartHosts'
import { workspaceLayoutStorage } from '../utils/workspaceLayoutStorage'

registerWidgetLocales()

const LAYOUT_CHOICES: readonly GridLayout[] = [
  '1x1',
  '1x2',
  '2x1',
  '1x3',
  '3x1',
  '1+2',
  '2+1',
  '1/2',
  '2/1',
  '2x2',
  '1x4',
  '4x1',
  '1+3',
  '1/3'
]

const props = defineProps<{
  tabId: string
  symbol: string
  timeframe: string
  gridLayout?: string
  layoutId?: string
  active: boolean
}>()

const host = ref<HTMLDivElement | null>(null)
const gridRef = shallowRef<ChartWidgetGrid | null>(null)
let syncingFromGrid = false
let freshnessTimer: number | undefined
let layoutSyncTimer: number | undefined
let pendingOpenLayoutId: string | undefined
const unsubs: Array<() => void> = []

const KNOWN_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d']

function isKnownTimeframe(tf: string): tf is Timeframe {
  return (KNOWN_TIMEFRAMES as string[]).includes(tf)
}

function isAllowedLayout(value: string | undefined): value is GridLayout {
  return Boolean(value && (LAYOUT_CHOICES as readonly string[]).includes(value))
}

function chartCountFor(layout: GridLayout): number {
  const shape = GRID_SHAPES[layout]
  if (shape.areas?.length) return shape.areas.length
  return shape.cols * shape.rows
}

function cellSymbols(count: number): string[] {
  const list = chartStore.state.watchlist
  const primary = props.symbol.trim().toUpperCase() || 'BTCUSDT'
  const out: string[] = [primary]
  for (let i = 0; i < count - 1; i++) {
    const next = list.find((s) => s !== primary && !out.includes(s)) ?? list[i + 1] ?? `SYM${i + 2}`
    out.push(next.toUpperCase())
  }
  return out
}

function syncLayoutIdFromSession(): void {
  const session = gridRef.value?.getLayoutSession()
  if (!session) return
  tabsStore.updateChartLayoutId(props.tabId, session.current()?.id)
}

function bindActiveWidget(widget: ChartWidget): void {
  for (const stop of unsubs.splice(0)) stop()

  const onSymbol = (symbol: string): void => {
    syncingFromGrid = true
    tabsStore.updateChartSymbol(props.tabId, symbol)
    chartStore.setSymbol(symbol)
    if (props.active) {
      chartStore.setFeedStatus('live')
      chartStore.setLastBarTime(Date.now())
    }
    layoutStore.appendLog(`[${props.tabId}] 活动格品种 ${symbol}`)
    syncingFromGrid = false
  }
  const onTf = (tf: string): void => {
    syncingFromGrid = true
    tabsStore.updateChartTimeframe(props.tabId, tf)
    if (isKnownTimeframe(tf)) chartStore.setTimeframe(tf)
    if (props.active) {
      chartStore.setFeedStatus('live')
      chartStore.setLastBarTime(Date.now())
    }
    layoutStore.appendLog(`[${props.tabId}] 活动格周期 ${tf}`)
    syncingFromGrid = false
  }

  let lastSymbol = widget.getSymbol()
  let lastTf = String(widget.getTimeframe())
  const poll = window.setInterval(() => {
    const active = gridRef.value?.getActiveWidget()
    if (!active) return
    const symbol = active.getSymbol()
    const tf = String(active.getTimeframe())
    if (symbol && symbol !== lastSymbol) {
      lastSymbol = symbol
      onSymbol(symbol)
    }
    if (tf && tf !== lastTf) {
      lastTf = tf
      onTf(tf)
    }
  }, 800)
  unsubs.push(() => window.clearInterval(poll))
}

async function openNamedLayout(layoutId: string): Promise<void> {
  const grid = gridRef.value
  if (!grid) return
  try {
    const ok = await grid.getLayoutSession()?.open(layoutId)
    if (ok) {
      tabsStore.updateChartLayoutId(props.tabId, layoutId)
      const layout = grid.getLayout()
      if (layout) tabsStore.updateChartGridLayout(props.tabId, layout)
      layoutStore.appendLog(`[${props.tabId}] 已打开多图布局 ${layoutId}`)
      return
    }
    const saved = layoutsStore.loadSavedLayout(layoutId)
    if (saved?.kind === 'chart' && saved.content) {
      const applied = await grid.getActiveWidget().applyLayoutContent(saved.content)
      if (applied) {
        tabsStore.updateChartLayoutId(props.tabId, layoutId)
        layoutStore.appendLog(`[${props.tabId}] 已将单图布局应用到活动格`)
        return
      }
    }
    layoutStore.appendLog(`[${props.tabId}] 打开布局失败：未找到 ${layoutId}`)
  } catch (error) {
    layoutStore.appendLog(`[${props.tabId}] 打开布局失败: ${String(error)}`)
  }
}

function applyShellLayout(layout: GridLayout): void {
  const grid = gridRef.value
  if (!grid) {
    tabsStore.updateChartGridLayout(props.tabId, layout)
    return
  }
  if (grid.getLayout() === layout) return
  grid.setLayout(layout)
  tabsStore.updateChartGridLayout(props.tabId, layout)
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
}

/**
 * Keep TradeCanvas native split picker (icon legends) + layouts menu,
 * but park them on the chart toolbar (same row as symbol) and hide the grid bar.
 */
function relocateNativeChrome(widget: ChartWidget): void {
  const slot = widget.getSlot('toolbar.right')
  const bar = host.value?.querySelector('.tcw-grid-bar') as HTMLElement | null
  if (!slot || !bar) return

  const layoutBtn = bar.querySelector('.tcw-grid-layout-btn') as HTMLElement | null
  const layoutsBtn = bar.querySelector('.tcw-layouts-btn') as HTMLElement | null
  if (!layoutBtn && !layoutsBtn) return

  // Order: split → named layouts → existing right-side controls (camera / settings…)
  if (layoutsBtn) slot.insertBefore(layoutsBtn, slot.firstChild)
  if (layoutBtn) slot.insertBefore(layoutBtn, slot.firstChild)
}

function createGrid(): void {
  if (!host.value) return
  for (const stop of unsubs.splice(0)) stop()
  gridRef.value?.destroy()
  gridRef.value = null
  pendingOpenLayoutId = props.layoutId

  const initialLayout: GridLayout = isAllowedLayout(props.gridLayout)
    ? props.gridLayout
    : '1x1'
  const count = chartCountFor(initialLayout)
  const symbols = cellSymbols(count)

  const grid = new ChartWidgetGrid(host.value, {
    layout: initialLayout,
    layoutChoices: LAYOUT_CHOICES,
    // Build native chrome (icon picker + full layouts menu), then hide the bar itself.
    bar: true,
    picture: false,
    layouts: {
      storage: workspaceLayoutStorage,
      autoSave: true,
      openLast: false
    },
    sync: {
      crosshair: true,
      time: true,
      symbol: false,
      interval: false,
      drawings: false,
      replay: false
    },
    adapter: () => new BinanceAdapter(),
    widget: {
      theme: 'dark',
      locale: 'zh',
      timeframe: (props.timeframe || '1h') as TimeFrame,
      historyLimit: 500,
      toolbar: true,
      drawingTools: true,
      statusBar: true,
      rangeBar: true,
      settings: true,
      objectTree: true,
      alerts: true,
      layouts: false,
      customTimeframes: true,
      intervalTyping: true,
      indicatorLegend: true,
      fullscreen: true,
      trading: false,
      watchlist: true,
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
      }
    },
    cells: symbols.map((symbol, index) => ({
      symbol,
      persistLayouts: { keyPrefix: `tcw:grid:${props.tabId}:${index}:` }
    })),
    onActiveChange: (_index, widget) => {
      bindActiveWidget(widget)
      relocateNativeChrome(widget)
      const symbol = widget.getSymbol()
      if (symbol) {
        syncingFromGrid = true
        tabsStore.updateChartSymbol(props.tabId, symbol)
        chartStore.setSymbol(symbol)
        syncingFromGrid = false
      }
    },
    onChartAdd: (_widget, index) => {
      layoutStore.appendLog(`[${props.tabId}] 多图格 #${index} 就绪`)
    }
  })

  gridRef.value = grid
  bindActiveWidget(grid.getActiveWidget())
  chartHosts.register(props.tabId, {
    kind: 'grid',
    setLayout: applyShellLayout,
    getLayout: () => gridRef.value?.getLayout() ?? null
  })

  const layoutPoll = window.setInterval(() => {
    const current = gridRef.value?.getLayout()
    if (current && current !== props.gridLayout) {
      tabsStore.updateChartGridLayout(props.tabId, current)
    }
  }, 1000)
  unsubs.push(() => window.clearInterval(layoutPoll))

  if (pendingOpenLayoutId) {
    const id = pendingOpenLayoutId
    pendingOpenLayoutId = undefined
    void openNamedLayout(id)
  }

  requestAnimationFrame(() => {
    relocateNativeChrome(grid.getActiveWidget())
    window.dispatchEvent(new Event('resize'))
  })
  layoutStore.appendLog(`ChartWidgetGrid 就绪 ${initialLayout}`)
}

onMounted(() => {
  createGrid()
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

watch(
  () => props.layoutId,
  (layoutId, prev) => {
    if (!layoutId || layoutId === prev || !gridRef.value) return
    void openNamedLayout(layoutId)
  }
)

watch(
  () => props.gridLayout,
  (layout) => {
    if (!layout || !isAllowedLayout(layout) || !gridRef.value) return
    if (gridRef.value.getLayout() === layout) return
    gridRef.value.setLayout(layout)
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
  }
)

watch(
  () => props.symbol,
  (symbol) => {
    if (syncingFromGrid || !gridRef.value) return
    void gridRef.value.getActiveWidget().setSymbol(symbol)
  }
)

watch(
  () => props.timeframe,
  (timeframe) => {
    if (syncingFromGrid || !gridRef.value) return
    void gridRef.value.getActiveWidget().setTimeframe(timeframe as TimeFrame)
  }
)

onBeforeUnmount(() => {
  chartHosts.unregister(props.tabId)
  if (freshnessTimer) window.clearInterval(freshnessTimer)
  if (layoutSyncTimer) window.clearInterval(layoutSyncTimer)
  for (const stop of unsubs.splice(0)) stop()
  gridRef.value?.destroy()
  gridRef.value = null
})
</script>

<template>
  <section class="grid-panel">
    <div ref="host" class="grid-host" />
  </section>
</template>

<style scoped>
.grid-panel,
.grid-host {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: #0f0f0f;
}

.grid-host {
  position: relative;
  overflow: hidden;
}

.grid-host :deep(.tcw-grid.tcw-root) {
  width: 100%;
  height: 100%;
  min-height: 0;
}

/* Hide sync/duplicate grid chrome; native split + layouts buttons are relocated to chart toolbar. */
.grid-host :deep(.tcw-grid-bar) {
  display: none !important;
}

.grid-host :deep(.tcw-grid-cells) {
  flex: 1;
  min-height: 0;
  height: 100%;
}

.grid-host :deep(.tcw-grid-cell .tcw-root) {
  width: 100%;
  height: 100%;
}
</style>

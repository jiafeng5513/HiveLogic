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
const sharedToolbar = ref<HTMLDivElement | null>(null)
const gridRef = shallowRef<ChartWidgetGrid | null>(null)
let syncingFromGrid = false
let freshnessTimer: number | undefined
let layoutSyncTimer: number | undefined
let pendingOpenLayoutId: string | undefined
const unsubs: Array<() => void> = []

/** Currently lifted toolbar + its original parent inside the cell widget root. */
let liftedToolbar: HTMLElement | null = null
let liftedHome: HTMLElement | null = null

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

function findWidgetRootByIndex(index: number): HTMLElement | null {
  if (index < 0 || !host.value) return null
  const cell = host.value.querySelectorAll('.tcw-grid-cell')[index]
  return (cell?.querySelector('.tcw-root') as HTMLElement | null) ?? null
}

/**
 * Size-only overrides after theme sync.
 * Keep control shorter than the bar so touch min(40px) icons still fit without clipping.
 */
const SHARED_TOOLBAR_SIZE_VARS: Record<string, string> = {
  '--tcw-toolbar-h': '52px',
  '--tcw-control-h': '36px',
  '--tcw-control-h-sm': '32px',
  '--tcw-icon': '18px',
  '--tcw-bar-pad': '12px',
  '--tcw-control-pad': '12px',
  '--tcw-space-1': '4px',
  '--tcw-space-2': '6px',
  '--tcw-space-3': '8px',
  '--tcw-space-4': '10px'
}

function applyToolbarSizeVars(el: HTMLElement): void {
  for (const [name, value] of Object.entries(SHARED_TOOLBAR_SIZE_VARS)) {
    el.style.setProperty(name, value)
  }
}

/** Toolbar is lifted out of .tcw-root; re-apply its theme tokens on the shared host. */
function syncSharedToolbarTheme(from: HTMLElement | null, toolbar?: HTMLElement | null): void {
  const shared = sharedToolbar.value
  if (!shared || !from) return
  const styles = getComputedStyle(from)
  for (let i = 0; i < styles.length; i++) {
    const name = styles.item(i)
    if (name.startsWith('--tcw-') || name.startsWith('--color-')) {
      shared.style.setProperty(name, styles.getPropertyValue(name))
    }
  }
  applyToolbarSizeVars(shared)
  if (toolbar) {
    applyToolbarSizeVars(toolbar)
    // Native CSS uses height:var(--tcw-toolbar-h); clear any stale inline clamp.
    toolbar.style.removeProperty('height')
    toolbar.style.removeProperty('max-height')
    toolbar.style.overflow = 'visible'
  }
  shared.style.color = styles.color
  shared.style.fontFamily = styles.fontFamily
  shared.style.fontSize = styles.fontSize
  shared.style.lineHeight = styles.lineHeight
  shared.dataset.tcwTheme = from.dataset.tcwTheme ?? from.getAttribute('data-theme') ?? 'dark'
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
      syncActiveChrome(grid.getActiveIndex())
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
  requestAnimationFrame(() => {
    syncActiveChrome(grid.getActiveIndex())
    window.dispatchEvent(new Event('resize'))
  })
}

function restoreLiftedToolbar(): void {
  if (liftedToolbar && liftedHome && liftedToolbar.isConnected) {
    liftedHome.insertBefore(liftedToolbar, liftedHome.firstChild)
  }
  liftedToolbar = null
  liftedHome = null
}

/** Park the active cell's native toolbar in the shared host (TV-style single bar). */
function liftActiveToolbar(activeIndex: number): void {
  const shared = sharedToolbar.value
  if (!shared) return

  const root = findWidgetRootByIndex(activeIndex)
  if (!root) return

  // Toolbar may already be in shared host from a previous lift of the same widget.
  let toolbar =
    (root.querySelector(':scope > .tcw-toolbar') as HTMLElement | null) ??
    (liftedToolbar?.isConnected ? liftedToolbar : null)

  if (!toolbar && liftedToolbar && shared.contains(liftedToolbar)) {
    toolbar = liftedToolbar
  }
  if (!toolbar) {
    toolbar = shared.querySelector('.tcw-toolbar') as HTMLElement | null
  }
  if (!toolbar) return

  if (liftedToolbar && liftedToolbar !== toolbar) {
    restoreLiftedToolbar()
  }

  if (toolbar.parentElement !== shared) {
    liftedHome = root
    liftedToolbar = toolbar
    shared.insertBefore(toolbar, shared.firstChild)
  } else {
    liftedToolbar = toolbar
    liftedHome = root
  }
  syncSharedToolbarTheme(root, toolbar)
}

/**
 * Native split picker + layouts menu buttons live on the shared bar
 * (siblings after the lifted toolbar).
 */
function relocateNativeChrome(): void {
  const shared = sharedToolbar.value
  const bar = host.value?.querySelector('.tcw-grid-bar') as HTMLElement | null
  if (!shared) return

  const layoutBtn =
    (bar?.querySelector('.tcw-grid-layout-btn') as HTMLElement | null) ??
    (shared.querySelector('.tcw-grid-layout-btn') as HTMLElement | null)
  const layoutsBtn =
    (bar?.querySelector('.tcw-layouts-btn') as HTMLElement | null) ??
    (shared.querySelector('.tcw-layouts-btn') as HTMLElement | null)

  // Park inside the lifted toolbar so they share the same control metrics.
  const toolbar = shared.querySelector('.tcw-toolbar') as HTMLElement | null
  const home = toolbar ?? shared

  // TV order on the right: layouts (save), then split picker last.
  if (layoutsBtn) home.appendChild(layoutsBtn)
  if (layoutBtn) home.appendChild(layoutBtn)

  for (const btn of [layoutBtn, layoutsBtn]) {
    if (!btn) continue
    applyToolbarSizeVars(btn)
    btn.style.removeProperty('width')
    btn.style.removeProperty('max-width')
    btn.style.removeProperty('transform')
    btn.style.removeProperty('zoom')
  }
}

function syncActiveSidebar(activeIndex: number): void {
  const grid = gridRef.value
  if (!grid) return
  grid.getWidgets().forEach((widget, index) => {
    widget.setFeatures({ sidebar: index === activeIndex })
  })
}

function syncActiveChrome(activeIndex: number): void {
  liftActiveToolbar(activeIndex)
  relocateNativeChrome()
  syncActiveSidebar(activeIndex)
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
}

function createGrid(): void {
  if (!host.value) return
  restoreLiftedToolbar()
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
      statusBar: false,
      rangeBar: false,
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
        'toolbar.trade': false,
        // Sidebars enabled per active cell in syncActiveSidebar.
        sidebar: false
      }
    },
    cells: symbols.map((symbol, index) => ({
      symbol,
      persistLayouts: { keyPrefix: `tcw:grid:${props.tabId}:${index}:` }
    })),
    onActiveChange: (index, widget) => {
      bindActiveWidget(widget)
      syncActiveChrome(index)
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
    syncActiveChrome(grid.getActiveIndex())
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
      const grid = gridRef.value
      if (grid) syncActiveChrome(grid.getActiveIndex())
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
    requestAnimationFrame(() => {
      const grid = gridRef.value
      if (grid) syncActiveChrome(grid.getActiveIndex())
      window.dispatchEvent(new Event('resize'))
    })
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
  restoreLiftedToolbar()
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
    <div ref="sharedToolbar" class="shared-toolbar-host" />
    <div ref="host" class="grid-host" />
  </section>
</template>

<style scoped>
.grid-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: #0f0f0f;
}

/* Colors/fonts from synced --tcw-*; height must stay above control/hit targets. */
.shared-toolbar-host {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  min-width: 0;
  min-height: var(--tcw-toolbar-h, 52px);
  gap: var(--tcw-space-3, 8px);
  padding-inline: var(--tcw-space-2, 6px);
  overflow: visible;
  background: var(--tcw-bg-surface, var(--tcw-bg, #131416));
  color: var(--tcw-text, #e6e3dc);
  font-family: var(--tcw-font, inherit);
  font-size: var(--tcw-font-size, 13px);
  border-bottom: 1px solid var(--tcw-border, #2a2b2f);
  box-sizing: border-box;
}

.shared-toolbar-host :deep(.tcw-toolbar) {
  flex: 1;
  min-width: 0;
  display: flex !important;
  align-items: center !important;
  gap: var(--tcw-space-2, 6px);
  height: var(--tcw-toolbar-h, 52px) !important;
  min-height: var(--tcw-toolbar-h, 52px) !important;
  max-height: none !important;
  overflow: visible !important;
  box-sizing: border-box;
  /* Host already draws the bottom edge. */
  border-bottom: none !important;
}

/* Coarse-pointer TC rules bump icons to max(40px, …); keep them inside the bar. */
.shared-toolbar-host :deep(.tcw-btn-icon) {
  width: var(--tcw-control-h, 36px) !important;
  height: var(--tcw-control-h, 36px) !important;
  max-height: calc(var(--tcw-toolbar-h, 52px) - 8px);
}

.shared-toolbar-host :deep(.tcw-btn),
.shared-toolbar-host :deep(.tcw-toolbar-symbol),
.shared-toolbar-host :deep(.tcw-dropdown-trigger) {
  height: var(--tcw-control-h, 36px) !important;
  max-height: calc(var(--tcw-toolbar-h, 52px) - 8px);
  box-sizing: border-box;
}

/* Split / layouts were born on the grid bar — restyle as normal toolbar controls. */
.shared-toolbar-host :deep(.tcw-grid-layout-btn),
.shared-toolbar-host :deep(.tcw-layouts-btn) {
  flex-shrink: 0;
  display: inline-flex !important;
  align-items: center;
  justify-content: center;
  gap: var(--tcw-space-2, 6px);
  height: var(--tcw-control-h, 36px) !important;
  min-height: var(--tcw-control-h, 36px) !important;
  min-width: var(--tcw-control-h, 36px);
  width: auto !important;
  max-width: none;
  padding: 0 var(--tcw-control-pad, 12px) !important;
  margin: 0;
  box-sizing: border-box;
  font-size: var(--tcw-font-size, 13px) !important;
  line-height: 1;
  color: var(--tcw-text-dim, #a9a6a0);
}

.shared-toolbar-host :deep(.tcw-grid-layout-btn svg),
.shared-toolbar-host :deep(.tcw-layouts-btn svg) {
  width: var(--tcw-icon, 18px) !important;
  height: var(--tcw-icon, 18px) !important;
  flex-shrink: 0;
}

.shared-toolbar-host :deep(.tcw-layouts-label) {
  font-size: var(--tcw-font-size, 13px);
  line-height: 1;
}

.grid-host {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.grid-host :deep(.tcw-grid.tcw-root) {
  width: 100%;
  height: 100%;
  min-height: 0;
}

/* Hide sync/duplicate grid chrome; buttons are relocated to shared toolbar. */
.grid-host :deep(.tcw-grid-bar) {
  display: none !important;
}

/* Hide per-cell toolbars; the active one is lifted into shared-toolbar-host. */
.grid-host :deep(.tcw-toolbar) {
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

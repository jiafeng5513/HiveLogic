<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, triggerRef, watch } from 'vue'
import { type TimeFrame } from '@tradecanvas/chart'
import { createChartAdapter } from '../market/createChartAdapter'
import { applyHivelogicTcwChrome, HIVELOGIC_DARK_THEME } from '../market/chartTheme'
import { ensureBinanceSpotEndpoints, type ExchangeId, type ProductKind } from '../market/types'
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
import { workspaceStore } from '../stores/workspace'
import { workspaceLayoutStorage } from '../utils/workspaceLayoutStorage'
import { createGridTrackController, type GridTrackController } from '../utils/gridTrackResize'
import {
  getLivePythonPlugins,
  recalculateActivePythonIndicator,
  schedulePythonRecalculate
} from '../python/orchestrator'
import { watchPythonLegendLabels } from '../python/legendLabel'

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
  exchange?: ExchangeId
  product?: ProductKind
  /** @deprecated use product */
  market?: ProductKind
  timeframe: string
  gridLayout?: string
  layoutId?: string
  active: boolean
}>()

function resolveProduct(): ProductKind {
  return props.product ?? props.market ?? 'spot'
}

function resolveExchange(): ExchangeId {
  return props.exchange ?? 'binance'
}

const host = ref<HTMLDivElement | null>(null)
const sharedToolbar = ref<HTMLDivElement | null>(null)
const sharedSidebar = ref<HTMLDivElement | null>(null)
const sharedStatusbar = ref<HTMLDivElement | null>(null)
const studyCell = shallowRef(0)
const gridRef = shallowRef<ChartWidgetGrid | null>(null)
// Widget labels change before the stream replaces its previous bars.
const feed = new WeakMap<ChartWidget, 'empty' | 'error' | 'loading'>()
const loadedMarkets = new WeakMap<ChartWidget, string>()
function widgetMarket(widget: ChartWidget) {
  return JSON.stringify([resolveExchange(), resolveProduct(), widget.getSymbol(), widget.getTimeframe()])
}
let syncingFromGrid = false
let freshnessTimer: number | undefined
let layoutSyncTimer: number | undefined
let pendingOpenLayoutId: string | undefined
const unsubs: Array<() => void> = []

/** Currently lifted toolbar + its original parent inside the cell widget root. */
let liftedToolbar: HTMLElement | null = null
let liftedHome: HTMLElement | null = null

/** Active cell's drawing sidebar parked in the shared left host. */
let liftedSidebar: HTMLElement | null = null
let liftedSidebarHome: HTMLElement | null = null
let liftedSidebarNext: ChildNode | null = null
let flyoutObserver: MutationObserver | null = null
let flyoutStyleObserver: MutationObserver | null = null
let flyoutStyleTarget: HTMLElement | null = null

/** Active cell's status/range bar parked in the shared bottom host. */
let liftedStatusbar: HTMLElement | null = null
let liftedStatusbarHome: HTMLElement | null = null
let liftedStatusbarNext: ChildNode | null = null
let priceStatusItem: { remove: () => void } | null = null

let trackController: GridTrackController | null = null

/** TV-style Chinese labels for TC range presets. */
const RANGE_PRESET_LABELS: Record<string, string> = {
  '1D': '1天',
  '5D': '5天',
  '1M': '1个月',
  '3M': '3个月',
  '6M': '6个月',
  YTD: 'YTD',
  '1Y': '1年',
  '5Y': '5年',
  All: '全部'
}

function syncGridTracks(): void {
  const layout = gridRef.value?.getLayout()
  if (!layout || !trackController) return
  trackController.sync(layout)
}

function relayoutGridTracks(): void {
  trackController?.relayout()
}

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
  const list = chartStore.watchlistSymbolsFor(resolveExchange(), resolveProduct())
  const primary = props.symbol.trim().toUpperCase() || 'BTCUSDT'
  const out: string[] = [primary]
  for (let i = 0; i < count - 1; i++) {
    const next = list.find((s) => !out.includes(s))
    out.push((next ?? primary).toUpperCase())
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

function findWidgetBody(root: HTMLElement | null): HTMLElement | null {
  return (root?.querySelector(':scope > .tcw-body') as HTMLElement | null) ?? null
}

/** Vars that selection/active chrome needs; getComputedStyle iteration can miss custom props. */
const TCW_THEME_VARS = [
  '--tcw-bg',
  '--tcw-bg-surface',
  '--tcw-bg-elevated',
  '--tcw-border',
  '--tcw-text',
  '--tcw-text-muted',
  '--tcw-text-dim',
  '--tcw-accent',
  '--tcw-accent-soft',
  '--tcw-accent-fill',
  '--tcw-accent-ink',
  '--tcw-active-bg',
  '--tcw-hover-bg',
  '--tcw-on-bg',
  '--tcw-on-fg',
  '--tcw-on-ring',
  '--tcw-on-icon-bg',
  '--tcw-on-icon-fg',
  '--tcw-on-icon-ring',
  '--tcw-menu-shadow',
  '--tcw-menu-radius',
  '--tcw-control-radius',
  '--tcw-font',
  '--tcw-font-size',
  '--tcw-sidebar-w',
  '--tcw-tool-h',
  '--tcw-tool-size',
  '--tcw-tool-icon',
  '--tcw-icon'
] as const

function copyTcwVars(from: HTMLElement, to: HTMLElement): void {
  const styles = getComputedStyle(from)
  for (let i = 0; i < styles.length; i++) {
    const name = styles.item(i)
    if (name.startsWith('--tcw-') || name.startsWith('--color-')) {
      to.style.setProperty(name, styles.getPropertyValue(name))
    }
  }
  for (const name of TCW_THEME_VARS) {
    const value = styles.getPropertyValue(name).trim()
    if (value) to.style.setProperty(name, value)
  }
  // Keep UI-preset hooks so on-icon tokens resolve like inside .tcw-root.
  for (const attr of ['data-tcw-ui', 'data-tcw-active', 'data-theme'] as const) {
    const value = from.getAttribute(attr)
    if (value != null) to.setAttribute(attr, value)
    else to.removeAttribute(attr)
  }
  to.style.color = styles.color
  to.style.fontFamily = styles.fontFamily
  to.style.fontSize = styles.fontSize
  to.style.lineHeight = styles.lineHeight
  // Chart canvas + chrome: Graphite ink → HiveLogic shell palette.
  applyHivelogicTcwChrome(from)
  applyHivelogicTcwChrome(to)
}

/** Mild size bump for the drawing rail; avoid oversized controls that crush the spacer. */
const SHARED_SIDEBAR_SIZE_VARS: Record<string, string> = {
  '--tcw-sidebar-w': '48px',
  '--tcw-tool-h': '34px',
  '--tcw-tool-icon': '18px'
}

function applySidebarSizeVars(el: HTMLElement): void {
  for (const [name, value] of Object.entries(SHARED_SIDEBAR_SIZE_VARS)) {
    el.style.setProperty(name, value)
  }
}

function syncSharedSidebarTheme(from: HTMLElement | null, sidebar?: HTMLElement | null): void {
  const shared = sharedSidebar.value
  if (!shared || !from) return
  copyTcwVars(from, shared)
  applySidebarSizeVars(shared)
  if (sidebar) applySidebarSizeVars(sidebar)
  shared.dataset.tcwTheme = from.dataset.tcwTheme ?? from.getAttribute('data-theme') ?? 'dark'
}

function stopFlyoutObserver(): void {
  flyoutObserver?.disconnect()
  flyoutObserver = null
  flyoutStyleObserver?.disconnect()
  flyoutStyleObserver = null
  flyoutStyleTarget = null
}

/** TC placeFlyout writes body-relative left/top after we park the menu — re-assert fixed coords. */
function positionSharedFlyout(flyout: HTMLElement): void {
  const sidebar = liftedSidebar
  const shared = sharedSidebar.value
  if (!sidebar) return

  const expanded =
    (sidebar.querySelector('[aria-expanded="true"]') as HTMLElement | null) ??
    (sidebar.querySelector('.tcw-sidebar-btn.tcw-active') as HTMLElement | null)
  const anchor = expanded ?? sidebar
  const ar = anchor.getBoundingClientRect()
  const sr = sidebar.getBoundingClientRect()
  const leftPx = `${Math.round(sr.right + 4)}px`
  const topPx = `${Math.round(Math.min(ar.top, window.innerHeight - 120))}px`
  const maxH = `${Math.max(120, window.innerHeight - Math.round(ar.top) - 12)}px`

  flyoutStyleObserver?.disconnect()

  // Park on body so the narrow rail cannot clip the menu panel.
  if (flyout.parentElement !== document.body) {
    document.body.appendChild(flyout)
  }
  if (shared) copyTcwVars(shared, flyout)

  const alreadyOk =
    flyout.style.position === 'fixed' &&
    flyout.style.left === leftPx &&
    flyout.style.top === topPx &&
    flyout.style.background !== ''

  if (!alreadyOk) {
    flyout.style.setProperty('position', 'fixed', 'important')
    flyout.style.setProperty('left', leftPx, 'important')
    flyout.style.setProperty('right', 'auto', 'important')
    flyout.style.setProperty('top', topPx, 'important')
    flyout.style.setProperty('z-index', '200', 'important')
    flyout.style.setProperty('max-height', maxH, 'important')
    flyout.style.setProperty('background', 'var(--tcw-bg-elevated, #1b1c1f)', 'important')
    flyout.style.setProperty('border', '1px solid var(--tcw-border, #2a2b2f)', 'important')
    flyout.style.setProperty('border-radius', 'var(--tcw-menu-radius, 6px)', 'important')
    flyout.style.setProperty(
      'box-shadow',
      'var(--tcw-menu-shadow, 0 8px 28px rgba(0,0,0,.45))',
      'important'
    )
    flyout.style.setProperty('min-width', '200px', 'important')
    flyout.style.setProperty('padding', '6px 0', 'important')
    flyout.style.setProperty('color', 'var(--tcw-text, #e6e3dc)', 'important')
    flyout.style.setProperty('overflow-y', 'auto', 'important')
  }

  if (!flyoutStyleObserver || flyoutStyleTarget !== flyout) {
    flyoutStyleTarget = flyout
    flyoutStyleObserver = new MutationObserver(() => {
      if (!liftedSidebar || !flyout.isConnected) return
      const expectLeft = `${Math.round(liftedSidebar.getBoundingClientRect().right + 4)}px`
      if (
        flyout.style.left !== expectLeft ||
        flyout.style.position !== 'fixed' ||
        flyout.parentElement !== document.body
      ) {
        positionSharedFlyout(flyout)
      }
    })
  }
  flyoutStyleObserver.observe(flyout, { attributes: true, attributeFilter: ['style'] })
}

function bindFlyoutObserver(body: HTMLElement | null): void {
  stopFlyoutObserver()
  if (!body) return
  flyoutObserver = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (!(node instanceof HTMLElement)) continue
        const flyout = node.classList.contains('tcw-flyout')
          ? node
          : (node.querySelector?.('.tcw-flyout') as HTMLElement | null)
        if (flyout) {
          positionSharedFlyout(flyout)
          requestAnimationFrame(() => positionSharedFlyout(flyout))
        }
      }
    }
  })
  flyoutObserver.observe(body, { childList: true })
}

/**
 * Size-only overrides after theme sync.
 * Keep control shorter than the bar so touch min(40px) icons still fit without clipping.
 */
const SHARED_TOOLBAR_SIZE_VARS: Record<string, string> = {
  '--tcw-toolbar-h': '40px',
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
  copyTcwVars(from, shared)
  applyToolbarSizeVars(shared)
  if (toolbar) {
    applyToolbarSizeVars(toolbar)
    // Native CSS uses height:var(--tcw-toolbar-h); clear any stale inline clamp.
    toolbar.style.removeProperty('height')
    toolbar.style.removeProperty('max-height')
    toolbar.style.overflow = 'visible'
  }
  shared.dataset.tcwTheme = from.dataset.tcwTheme ?? from.getAttribute('data-theme') ?? 'dark'
}

function bindPythonDataHook(widget: ChartWidget): void {
  let chart: ReturnType<ChartWidget['getChart']> | null = null
  try {
    chart = widget.getChart()
  } catch {
    return
  }
  if (!chart) return

  const onDataUpdate = (): void => {
    if (!props.active) return
    try {
      if ((chart?.getData()?.length ?? 0) === 0) return
    } catch {
      return
    }
    schedulePythonRecalculate('data-update', 400)
  }

  // Pan-left loads older bars via prependBars — that does NOT emit dataUpdate.
  // historyLoad { state:'loaded', count } is the signal to extend Python series.
  // Chart.on delivers ChartEvent<T> → fields live on `.payload` (same as indicatorChange).
  const onHistoryLoad = (ev?: {
    payload?: { state?: string; count?: number }
    state?: string
    count?: number
  }): void => {
    if (!props.active) return
    const state = ev?.payload?.state ?? ev?.state
    const count = ev?.payload?.count ?? ev?.count
    if (state && state !== 'loaded') return
    if (typeof count === 'number' && count <= 0) return
    try {
      if ((chart?.getData()?.length ?? 0) === 0) return
    } catch {
      return
    }
    schedulePythonRecalculate('history-load', 350)
  }

  // Gear dialog → Inputs confirm: re-run Python with the new params.
  // Chart.on delivers ChartEvent<T> → read fields from `.payload`.
  const onIndicatorChange = (ev: {
    payload?: { change?: string; instanceId?: string }
    change?: string
    instanceId?: string
  }): void => {
    if (!props.active) return
    const change = ev?.payload?.change ?? ev?.change
    const instanceId = ev?.payload?.instanceId ?? ev?.instanceId
    if (change !== 'params') return
    layoutStore.appendLog(`[python] 参数变更${instanceId ? ` #${instanceId}` : ''} → 重算`)
    schedulePythonRecalculate('params-change', 120)
  }

  chart.on('dataUpdate', onDataUpdate)
  chart.on('historyLoad', onHistoryLoad)
  chart.on('indicatorChange', onIndicatorChange)

  // TC chip labels only append 3 numbers; keep rewriting with the full META.inputs list.
  const legendRoot = (host.value as HTMLElement | null) ?? document.body
  const stopLegendWatch = watchPythonLegendLabels(
    legendRoot,
    () => {
      try {
        return widget.getChart()
      } catch {
        return null
      }
    },
    () => {
      try {
        return getLivePythonPlugins(widget.getChart())
      } catch {
        return undefined
      }
    }
  )

  unsubs.push(() => {
    stopLegendWatch()
    try {
      chart?.off('dataUpdate', onDataUpdate)
    } catch {
      // chart may already be disposed
    }
    try {
      chart?.off('historyLoad', onHistoryLoad)
    } catch {
      // chart may already be disposed
    }
    try {
      chart?.off('indicatorChange', onIndicatorChange)
    } catch {
      // chart may already be disposed
    }
  })

  // Bars may already be present when we bind.
  if (props.active && (chart.getData()?.length ?? 0) > 0) {
    schedulePythonRecalculate('chart-bind-ready', 200)
  }
}

function bindActiveWidget(widget: ChartWidget): void {
  for (const stop of unsubs.splice(0)) stop()

  const onSymbol = (symbol: string): void => {
    syncingFromGrid = true
    tabsStore.updateChartSymbol(props.tabId, symbol)
    chartStore.setSymbol(symbol, resolveProduct(), resolveExchange())
    if (props.active) {
      chartStore.setFeedStatus('live')
      chartStore.setLastBarTime(Date.now())
      schedulePythonRecalculate('symbol-change', 800)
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
      schedulePythonRecalculate('timeframe-change', 800)
    }
    layoutStore.appendLog(`[${props.tabId}] 活动格周期 ${tf}`)
    syncingFromGrid = false
  }

  bindPythonDataHook(widget)

  let lastSymbol = widget.getSymbol()
  let lastTf = String(widget.getTimeframe())
  const poll = window.setInterval(() => {
    const active = gridRef.value?.getActiveWidget()
    if (!active) return
    const symbol = active.getSymbol()
    const tf = String(active.getTimeframe())
    if (symbol && symbol !== lastSymbol) {
      triggerRef(studyCell)
      lastSymbol = symbol
      onSymbol(symbol)
    }
    if (tf && tf !== lastTf) {
      triggerRef(studyCell)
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
      syncGridTracks()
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
    syncGridTracks()
    window.dispatchEvent(new Event('resize'))
  })
}

function restoreLiftedToolbar(): void {
  // Pull grid chrome off the cell toolbar before putting it back, otherwise
  // those page-level buttons disappear with the restored (hidden) toolbar.
  relocateNativeChrome()
  if (liftedToolbar && liftedHome && liftedToolbar.isConnected) {
    liftedHome.insertBefore(liftedToolbar, liftedHome.firstChild)
  }
  liftedToolbar = null
  liftedHome = null
  relocateNativeChrome()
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
 * Native split picker + layouts menu must stay on the shared host itself
 * (siblings of the lifted toolbar). Parking them inside a cell toolbar makes
 * them vanish when restoreLiftedToolbar runs on active-cell change.
 */
function findNativeChromeBtn(selector: string): HTMLElement | null {
  const shared = sharedToolbar.value
  const bar = host.value?.querySelector('.tcw-grid-bar') as HTMLElement | null
  return (
    (shared?.querySelector(`:scope > ${selector}`) as HTMLElement | null) ??
    (bar?.querySelector(selector) as HTMLElement | null) ??
    (shared?.querySelector(selector) as HTMLElement | null) ??
    (host.value?.querySelector(selector) as HTMLElement | null)
  )
}

function relocateNativeChrome(): void {
  const shared = sharedToolbar.value
  if (!shared) return

  const layoutBtn = findNativeChromeBtn('.tcw-grid-layout-btn')
  const layoutsBtn = findNativeChromeBtn('.tcw-layouts-btn')

  // Always park on shared host — never inside the per-cell .tcw-toolbar.
  if (layoutsBtn) shared.appendChild(layoutsBtn)
  if (layoutBtn) shared.appendChild(layoutBtn)

  for (const btn of [layoutBtn, layoutsBtn]) {
    if (!btn) continue
    applyToolbarSizeVars(btn)
    btn.style.removeProperty('width')
    btn.style.removeProperty('max-width')
    btn.style.removeProperty('transform')
    btn.style.removeProperty('zoom')
    btn.style.display = ''
  }
}

function syncActiveSidebar(activeIndex: number): void {
  const grid = gridRef.value
  if (!grid) return
  grid.getWidgets().forEach((widget, index) => {
    widget.setFeatures({ sidebar: index === activeIndex })
  })
}

function syncActiveStatusbar(activeIndex: number): void {
  const grid = gridRef.value
  if (!grid) return
  grid.getWidgets().forEach((widget, index) => {
    const on = index === activeIndex
    widget.setFeatures({
      statusBar: on,
      'statusBar.range': on,
      // Keep chart timeframe; only change the visible window (TV-like).
      'statusBar.rangeTimeframe': false,
      goToDate: on
    })
  })
}

function localizeRangeButtons(statusbar: HTMLElement): void {
  statusbar.querySelectorAll<HTMLElement>('.tcw-range-btn[data-range]').forEach((btn) => {
    const key = btn.dataset.range
    if (key && RANGE_PRESET_LABELS[key]) btn.textContent = RANGE_PRESET_LABELS[key]
  })
}

function syncSharedStatusbarTheme(from: HTMLElement | null, statusbar?: HTMLElement | null): void {
  const shared = sharedStatusbar.value
  if (!shared || !from) return
  copyTcwVars(from, shared)
  if (statusbar) copyTcwVars(from, statusbar)
  shared.dataset.tcwTheme = from.dataset.tcwTheme ?? from.getAttribute('data-theme') ?? 'dark'
}

function clearPriceStatusItem(): void {
  priceStatusItem?.remove()
  priceStatusItem = null
}

/** Demo-like "价格: 市价" chip before the live indicator on the right. */
function ensurePriceStatusItem(activeIndex: number): void {
  clearPriceStatusItem()
  const widget = gridRef.value?.getWidget(activeIndex)
  if (!widget) return
  priceStatusItem = widget.addStatusBarItem({
    id: 'hl-price-mode',
    text: '价格: 市价',
    label: '价格',
    side: 'right'
  })
}

function restoreLiftedStatusbar(): void {
  clearPriceStatusItem()
  if (liftedStatusbar && liftedStatusbarHome && liftedStatusbar.isConnected) {
    if (liftedStatusbarNext && liftedStatusbarNext.parentNode === liftedStatusbarHome) {
      liftedStatusbarHome.insertBefore(liftedStatusbar, liftedStatusbarNext)
    } else {
      liftedStatusbarHome.appendChild(liftedStatusbar)
    }
  }
  liftedStatusbar = null
  liftedStatusbarHome = null
  liftedStatusbarNext = null
}

/** Park the active cell's range/status bar in the shared bottom host (TV-style). */
function liftActiveStatusbar(activeIndex: number): void {
  const shared = sharedStatusbar.value
  if (!shared) return

  const root = findWidgetRootByIndex(activeIndex)
  if (!root) return

  let statusbar =
    (root.querySelector(':scope > .tcw-statusbar') as HTMLElement | null) ??
    (liftedStatusbar?.isConnected ? liftedStatusbar : null)

  if (!statusbar && liftedStatusbar && shared.contains(liftedStatusbar)) {
    statusbar = liftedStatusbar
  }
  if (!statusbar) {
    statusbar = shared.querySelector(':scope > .tcw-statusbar') as HTMLElement | null
  }
  if (!statusbar) return

  if (liftedStatusbar && liftedStatusbar !== statusbar) {
    restoreLiftedStatusbar()
  }

  if (statusbar.parentElement !== shared) {
    liftedStatusbarHome = root
    liftedStatusbarNext = statusbar.nextSibling
    liftedStatusbar = statusbar
    shared.appendChild(statusbar)
  } else {
    liftedStatusbar = statusbar
    liftedStatusbarHome = root
  }

  syncSharedStatusbarTheme(root, statusbar)
  localizeRangeButtons(statusbar)
  ensurePriceStatusItem(activeIndex)
}

function restoreLiftedSidebar(): void {
  stopFlyoutObserver()
  if (liftedSidebar && liftedSidebarHome && liftedSidebar.isConnected) {
    if (liftedSidebarNext && liftedSidebarNext.parentNode === liftedSidebarHome) {
      liftedSidebarHome.insertBefore(liftedSidebar, liftedSidebarNext)
    } else {
      liftedSidebarHome.insertBefore(liftedSidebar, liftedSidebarHome.firstChild)
    }
  }
  liftedSidebar = null
  liftedSidebarHome = null
  liftedSidebarNext = null
}

/** Park the active cell's drawing sidebar in the shared left host (TV-style). */
function liftActiveSidebar(activeIndex: number): void {
  const shared = sharedSidebar.value
  if (!shared) return

  const root = findWidgetRootByIndex(activeIndex)
  const body = findWidgetBody(root)
  if (!root || !body) return

  let sidebar =
    (body.querySelector(':scope > .tcw-sidebar') as HTMLElement | null) ??
    (liftedSidebar?.isConnected ? liftedSidebar : null)

  if (!sidebar && liftedSidebar && shared.contains(liftedSidebar)) {
    sidebar = liftedSidebar
  }
  if (!sidebar) {
    sidebar = shared.querySelector(':scope > .tcw-sidebar') as HTMLElement | null
  }
  if (!sidebar) return

  if (liftedSidebar && liftedSidebar !== sidebar) {
    restoreLiftedSidebar()
  }

  if (sidebar.parentElement !== shared) {
    liftedSidebarHome = body
    liftedSidebarNext = sidebar.nextSibling
    liftedSidebar = sidebar
    shared.appendChild(sidebar)
  } else {
    liftedSidebar = sidebar
    liftedSidebarHome = body
  }

  syncSharedSidebarTheme(root, sidebar)
  bindFlyoutObserver(body)
}

function syncActiveChrome(activeIndex: number): void {
  liftActiveToolbar(activeIndex)
  relocateNativeChrome()
  // Return previous chrome while the prior widget still has those features on.
  restoreLiftedSidebar()
  restoreLiftedStatusbar()
  syncActiveSidebar(activeIndex)
  syncActiveStatusbar(activeIndex)
  // Feature toggle rebuilds DOM asynchronously; lift once it appears.
  requestAnimationFrame(() => {
    liftActiveSidebar(activeIndex)
    liftActiveStatusbar(activeIndex)
    requestAnimationFrame(() => {
      liftActiveSidebar(activeIndex)
      liftActiveStatusbar(activeIndex)
    })
  })
  // TC applyShape resets equal fr — re-apply saved track sizes.
  syncGridTracks()
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
}

function createGrid(): void {
  if (!host.value) {
    layoutStore.appendLog(`创建多图网格跳过：host DOM 未就绪 (${props.tabId})`)
    return
  }
  restoreLiftedStatusbar()
  restoreLiftedSidebar()
  restoreLiftedToolbar()
  trackController?.destroy()
  trackController = null
  for (const stop of unsubs.splice(0)) stop()
  chartHosts.unregister(props.tabId)
  gridRef.value?.destroy()
  gridRef.value = null
  pendingOpenLayoutId = props.layoutId

  // Register a stub host immediately so orchestrator retries can see this tab
  // even if ChartWidgetGrid construction is slow.
  chartHosts.register(props.tabId, {
    kind: 'grid',
    feedState: index => {
      const widget = gridRef.value?.getWidget(index)
      return widget && feed.get(widget) || 'loading'
    },
    hasCurrentBars: index => {
      const widget = gridRef.value?.getWidget(index)
      return !!widget && loadedMarkets.get(widget) === widgetMarket(widget)
    },
    cellCount: () => gridRef.value?.getWidgets().length ?? 0,
    activeCell: () => studyCell.value,
    activateCell: index => gridRef.value?.setActive(index),
    widgetAt: index => gridRef.value?.getWidget(index) ?? null,
    setLayout: applyShellLayout,
    getLayout: () => gridRef.value?.getLayout() ?? null,
    getActiveWidget: () => {
      try {
        return gridRef.value?.getActiveWidget() ?? null
      } catch {
        return null
      }
    },
    getActiveChart: () => {
      try {
        return gridRef.value?.getActiveWidget()?.getChart() ?? null
      } catch {
        return null
      }
    }
  })
  layoutStore.appendLog(`ChartWidgetGrid host 已注册 ${props.tabId}`)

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
      // Keep multi-chart cells fully independent (pan/zoom + crosshair).
      crosshair: false,
      time: false,
      symbol: false,
      interval: false,
      drawings: false,
      replay: false
    },
    adapter: () => createChartAdapter(resolveExchange(), resolveProduct()),
    widget: {
      theme: HIVELOGIC_DARK_THEME,
      locale: 'zh',
      timeframe: (props.timeframe || '1h') as TimeFrame,
      // H1: page size only (Binance ≤1000/request). Long lookback pages via loadMoreHistory.
      historyLimit: 1000,
      historyPageSize: 1000,
      toolbar: true,
      drawingTools: true,
      // Built per active cell in syncActiveStatusbar, then lifted to shared host.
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
      // L1: shell LeftSidebar owns watchlist; disable TC duplicate panel.
      watchlist: false,
      timeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
      symbols: chartStore.watchlistSymbolsFor(resolveExchange(), resolveProduct()),
      features: {
        'hotkeys.symbolSearch': false,
        accountPanel: false,
        orderTicket: false,
        tradeButtons: false,
        bracketOrders: false,
        depthLadder: false,
        tape: false,
        'toolbar.trade': false,
        // Show indicator params in the chip label; hide live plot prices.
        'indicatorLegend.values': false,
        // Sidebars / range bar enabled per active cell, then DOM-lifted.
        sidebar: false,
        statusBar: false,
        'statusBar.range': false,
        'statusBar.rangeTimeframe': false,
        goToDate: false
      }
    },
    cells: symbols.map((symbol, index) => ({
      symbol,
      persistLayouts: { keyPrefix: `tcw:grid:${props.tabId}:${index}:` }
    })),
    onActiveChange: (index, widget) => {
      studyCell.value = index
      bindActiveWidget(widget)
      syncActiveChrome(index)
      const symbol = widget.getSymbol()
      if (symbol) {
        syncingFromGrid = true
        tabsStore.updateChartSymbol(props.tabId, symbol)
        chartStore.setSymbol(symbol, resolveProduct(), resolveExchange())
        syncingFromGrid = false
      }
    },
    onChartAdd: (widget, index) => {
      const chart = widget.getChart()
      if (chart.getData().length) loadedMarkets.set(widget, widgetMarket(widget))
      const reset = () => { loadedMarkets.delete(widget); feed.delete(widget) }
      chart.on('symbolChange', reset)
      chart.on('timeframeChange', reset)
      chart.on('dataUpdate', ({ payload }) => {
        if (payload.kind === 'error') feed.set(widget, 'error')
        if (payload.kind === 'bars') {
          feed.set(widget, chart.getData().length ? 'loading' : 'empty')
          loadedMarkets.set(widget, widgetMarket(widget))
        }
      })
      layoutStore.appendLog(`[${props.tabId}] 多图格 #${index} 就绪`)
      // Do NOT read `grid` here: ChartWidgetGrid may call onChartAdd during
      // construction, before `const grid = new ChartWidgetGrid(...)` finishes
      // (TDZ → ReferenceError, grid never mounts).
      const activeIndex = gridRef.value?.getActiveIndex() ?? 0
      if (props.active && index === activeIndex) {
        try {
          bindActiveWidget(widget)
        } catch (error) {
          layoutStore.appendLog(`绑定活动图失败: ${String(error)}`)
        }
        schedulePythonRecalculate('chart-ready', 800)
        window.setTimeout(() => {
          void recalculateActivePythonIndicator('chart-ready-late')
        }, 3000)
      }
    }
  })

  gridRef.value = grid
  studyCell.value = grid.getActiveIndex()

  try {
    const active = grid.getActiveWidget()
    if (active) bindActiveWidget(active)
  } catch (error) {
    layoutStore.appendLog(`绑定活动图失败: ${String(error)}`)
  }

  trackController = createGridTrackController({
    tabId: props.tabId,
    getCellsEl: () => host.value?.querySelector('.tcw-grid-cells') as HTMLElement | null
  })

  const layoutPoll = window.setInterval(() => {
    const current = gridRef.value?.getLayout()
    if (current && current !== props.gridLayout) {
      tabsStore.updateChartGridLayout(props.tabId, current)
      syncGridTracks()
    }
  }, 1000)
  unsubs.push(() => window.clearInterval(layoutPoll))

  // Keep retrying bind + python once the widget chart exists (Binance may still be loading).
  const readyPoll = window.setInterval(() => {
    if (!props.active) return
    try {
      const widget = gridRef.value?.getActiveWidget()
      const chart = widget?.getChart?.()
      if (!widget || !chart) return
      if ((chart.getData()?.length ?? 0) === 0) return
      window.clearInterval(readyPoll)
      bindActiveWidget(widget)
      schedulePythonRecalculate('grid-data-ready', 100)
    } catch {
      // keep polling
    }
  }, 500)
  unsubs.push(() => window.clearInterval(readyPoll))

  if (pendingOpenLayoutId) {
    const id = pendingOpenLayoutId
    pendingOpenLayoutId = undefined
    void openNamedLayout(id)
  }

  requestAnimationFrame(() => {
    try {
      syncActiveChrome(grid.getActiveIndex())
      syncGridTracks()
    } catch (error) {
      layoutStore.appendLog(`初始 chrome 同步失败: ${String(error)}`)
    }
    window.dispatchEvent(new Event('resize'))
  })
  layoutStore.appendLog(`ChartWidgetGrid 就绪 ${initialLayout}`)
}

onMounted(() => {
  // Wait a frame so the absolute stage-layer has a non-zero size.
  requestAnimationFrame(() => {
    void ensureBinanceSpotEndpoints().finally(() => {
      try {
        createGrid()
      } catch (error) {
        layoutStore.appendLog(`创建多图网格失败: ${String(error)}`)
        console.error('[grid] createGrid failed', error)
      }
    })
  })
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
    schedulePythonRecalculate('tab-active', 400)
    requestAnimationFrame(() => {
      const grid = gridRef.value
      if (grid) syncActiveChrome(grid.getActiveIndex())
      relayoutGridTracks()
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
      syncGridTracks()
      window.dispatchEvent(new Event('resize'))
    })
  }
)

watch(
  () => props.symbol,
  (symbol) => {
    if (syncingFromGrid || !gridRef.value) return
    void gridRef.value.getActiveWidget().setSymbol(symbol)
    if (props.active) schedulePythonRecalculate('symbol-prop', 1000)
  }
)

watch(
  () => props.timeframe,
  (timeframe) => {
    if (syncingFromGrid || !gridRef.value) return
    void gridRef.value.getActiveWidget().setTimeframe(timeframe as TimeFrame)
    if (props.active) schedulePythonRecalculate('timeframe-prop', 1000)
  }
)

watch(
  () => workspaceStore.state.pythonStatus,
  (status) => {
    if (!props.active || status !== 'running') return
    schedulePythonRecalculate('python-running', 300)
  },
  { immediate: true }
)

watch(
  () => workspaceStore.state.activeIndicatorPath,
  (path) => {
    if (!props.active || !path) return
    schedulePythonRecalculate('active-indicator', 300)
  }
)

onBeforeUnmount(() => {
  restoreLiftedStatusbar()
  restoreLiftedSidebar()
  restoreLiftedToolbar()
  trackController?.destroy()
  trackController = null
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
    <div class="grid-body">
      <div ref="sharedSidebar" class="shared-sidebar-host" />
      <div ref="host" class="grid-host" />
    </div>
    <div ref="sharedStatusbar" class="shared-statusbar-host" />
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
  background: var(--bg-app);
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
  background: var(--tcw-bg-surface, var(--bg-panel));
  color: var(--tcw-text, var(--text));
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

.grid-body {
  display: flex;
  flex-direction: row;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.shared-sidebar-host {
  position: relative;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  align-self: stretch;
  width: var(--tcw-sidebar-w, 48px);
  min-width: var(--tcw-sidebar-w, 48px);
  overflow: visible;
  background: var(--tcw-bg-surface, var(--bg-panel));
  color: var(--tcw-text, var(--text));
  border-right: 1px solid var(--tcw-border, var(--border-soft));
  z-index: 25;
}

.shared-sidebar-host:empty {
  width: 0;
  min-width: 0;
  border-right: none;
}

.shared-sidebar-host :deep(.tcw-sidebar) {
  --tcw-tool-size: min(var(--tcw-tool-h, 34px), calc(var(--tcw-sidebar-w, 48px) - 6px));
  display: flex !important;
  flex-direction: column;
  align-items: center;
  height: 100%;
  width: 100%;
  padding: 4px 0;
  box-sizing: border-box;
  border-right: none !important;
}

/* Keep every tool on the same square footprint (split wraps included). */
.shared-sidebar-host :deep(.tcw-sidebar > .tcw-sidebar-split) {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: center;
  width: var(--tcw-tool-size);
  height: var(--tcw-tool-size);
}

.shared-sidebar-host :deep(.tcw-sidebar .tcw-sidebar-btn) {
  width: var(--tcw-tool-size) !important;
  height: var(--tcw-tool-size) !important;
  min-width: var(--tcw-tool-size);
  min-height: var(--tcw-tool-size);
  margin: 1px 0;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  align-self: center;
  border-radius: var(--tcw-control-radius, 4px);
  box-sizing: border-box;
}

.shared-sidebar-host :deep(.tcw-sidebar .tcw-sidebar-btn svg),
.shared-sidebar-host :deep(.tcw-sidebar-icon svg) {
  width: var(--tcw-tool-icon, 18px);
  height: var(--tcw-tool-icon, 18px);
}

/*
 * Official TC active chrome uses --tcw-on-icon-*; after DOM-lift those tokens
 * can be missing, so keep visible fallbacks matching the demo highlight.
 */
.shared-sidebar-host :deep(.tcw-sidebar-btn.tcw-active),
.shared-sidebar-host :deep(.tcw-sidebar-btn[aria-pressed='true']) {
  color: var(--tcw-on-icon-fg, var(--tcw-text, #e6e3dc)) !important;
  background: var(--tcw-on-icon-bg, var(--tcw-active-bg, rgba(230, 227, 220, 0.14))) !important;
  box-shadow: var(--tcw-on-icon-ring, none);
}

.shared-sidebar-host :deep(.tcw-sidebar-spacer) {
  flex: 1 1 auto;
  min-height: 8px;
  align-self: stretch;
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
  background: var(--bg-app);
}

.grid-host :deep(.tcw-grid-cell .tcw-root) {
  width: 100%;
  height: 100%;
  background: var(--bg-app);
}

.grid-host :deep(.tcw-chart),
.grid-host :deep(.tcw-body) {
  background: var(--bg-app);
}

/* Hide sync/duplicate grid chrome; buttons are relocated to shared toolbar. */
.grid-host :deep(.tcw-grid-bar) {
  display: none !important;
}

/* Hide per-cell toolbars; the active one is lifted into shared-toolbar-host. */
.grid-host :deep(.tcw-toolbar) {
  display: none !important;
}

/* Hide in-cell drawing chrome; the active sidebar is lifted into shared-sidebar-host. */
.grid-host :deep(.tcw-sidebar),
.grid-host :deep(.tcw-sidebar-fab) {
  display: none !important;
}

/* Hide in-cell status/range bar; the active one is lifted into shared-statusbar-host. */
.grid-host :deep(.tcw-statusbar) {
  display: none !important;
}

.shared-statusbar-host {
  display: flex;
  align-items: stretch;
  flex-shrink: 0;
  min-width: 0;
  min-height: 34px;
  padding: 0 10px;
  overflow: visible;
  background: var(--tcw-bg-surface, var(--bg-panel));
  color: var(--tcw-text-muted, var(--text-muted));
  border-top: 1px solid var(--tcw-border, var(--border-soft));
  z-index: 20;
  box-sizing: border-box;
}

.shared-statusbar-host:empty {
  display: none;
  min-height: 0;
  padding: 0;
  border-top: none;
}

.shared-statusbar-host :deep(.tcw-statusbar) {
  display: flex !important;
  align-items: center !important;
  flex: 1;
  min-width: 0;
  width: 100%;
  min-height: 34px;
  padding: 6px 6px !important;
  border-top: none !important;
  box-sizing: border-box;
}

.shared-statusbar-host :deep(.tcw-range-bar) {
  gap: 4px !important;
  margin-block: 0 !important;
}

.shared-statusbar-host :deep(.tcw-range-btn) {
  font-size: 12px;
  line-height: 1.2;
  padding: 5px 10px !important;
}

.shared-statusbar-host :deep(.tcw-status-right) {
  gap: 14px !important;
  padding-inline-end: 6px;
  align-items: center;
}

.shared-statusbar-host :deep(.tcw-status-indicator) {
  gap: 8px !important;
}

.shared-statusbar-host :deep(.tcw-status-host-item) {
  color: var(--tcw-text-muted, #a9a6a0);
  font-size: 12px;
  white-space: nowrap;
}

.shared-statusbar-host :deep(.tcw-status-clock) {
  padding: 0 6px;
  border-radius: var(--tcw-control-radius, 4px);
  color: var(--tcw-text, #e6e3dc);
}

.shared-statusbar-host :deep(.tcw-status-scale) {
  display: flex !important;
  align-items: center;
  gap: 4px !important;
  padding-inline-start: 10px !important;
  margin-inline-start: 2px;
  border-inline-start: 1px solid var(--tcw-border, #2a2b2f);
}

.shared-statusbar-host :deep(.tcw-status-scale-btn) {
  height: 24px !important;
  min-width: 28px;
  padding: 0 8px !important;
  border-radius: var(--tcw-control-radius, 4px);
  color: var(--tcw-text-dim, #a9a6a0);
  background: transparent;
  font-size: 12px;
  line-height: 1;
}

/* Demo-like selected chip (blue/accent fill), not accent-colored text alone. */
.shared-statusbar-host :deep(.tcw-status-scale-btn[aria-pressed='true']) {
  color: var(--tcw-accent-ink, #131416) !important;
  background: var(--tcw-accent, #7d9bff) !important;
  font-weight: 600;
}

.shared-statusbar-host :deep(.tcw-range-btn.tcw-active),
.shared-statusbar-host :deep(.tcw-range-btn[aria-pressed='true']) {
  color: var(--tcw-text, #e6e3dc);
  background: var(--tcw-active-bg, rgba(230, 227, 220, 0.12));
}

.grid-host :deep(.tcw-grid-cells) {
  position: relative;
  flex: 1;
  min-height: 0;
  height: 100%;
}
</style>

<!-- Flyouts are parked on document.body; keep row metrics out of the narrow rail. -->
<style>
body > .tcw-flyout .tcw-flyout-item,
body > .tcw-flyout button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: auto !important;
  height: auto !important;
  min-height: 32px;
  padding: 6px 12px !important;
  margin: 0 !important;
  box-sizing: border-box;
  font-size: 13px;
  line-height: 1.3;
}

body > .tcw-flyout .tcw-flyout-header {
  padding: 8px 12px 4px;
  font-size: 11px;
  line-height: 1.3;
  opacity: 0.7;
}

body > .tcw-flyout svg {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

/* Multi-chart track resize hit targets (created outside Vue scoped CSS). */
.hl-grid-splitters {
  position: absolute;
  inset: 0;
  z-index: 40;
  pointer-events: none;
}

.hl-grid-splitter {
  position: absolute;
  pointer-events: auto;
  background: transparent;
  touch-action: none;
  user-select: none;
}

.hl-grid-splitter--col {
  top: 0;
  bottom: 0;
  width: 8px;
  cursor: col-resize;
}

.hl-grid-splitter--row {
  left: 0;
  right: 0;
  height: 8px;
  cursor: row-resize;
}

.hl-grid-splitter:hover,
.hl-grid-splitter.is-dragging {
  background: color-mix(in srgb, var(--tcw-accent, #7d9bff) 55%, transparent);
}
</style>

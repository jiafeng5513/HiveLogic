import { computed, reactive, readonly } from 'vue'
import { flushExercises } from '../learning/exerciseSession'
import { layoutStore } from './layout'
import { requestWorkspaceUiPersist } from '../utils/workspaceUiPersist'
import {
  EXCHANGE_LABEL,
  PRODUCT_LABEL,
  normalizeExchange,
  normalizeProduct,
  type ExchangeId,
  type ProductKind
} from '../market/types'

export type ChartPaneMode = 'single' | 'grid'

export type ChartTab = {
  id: string
  kind: 'chart'
  title: string
  symbol: string
  exchange: ExchangeId
  product: ProductKind
  /** @deprecated migrated to `product` */
  market?: ProductKind
  timeframe: string
  layoutId?: string
  /** single = ChartWidget；grid = ChartWidgetGrid */
  paneMode?: ChartPaneMode
  /** ChartWidgetGrid 初始排列；仅 paneMode=grid 有意义 */
  gridLayout?: string
}

export type SettingsTab = {
  id: string
  kind: 'settings'
  title: '设置'
}

export type NewTab = {
  id: string
  kind: 'newtab'
  title: '新标签页'
}

export type ScreenerTab = {
  id: string
  kind: 'screener'
  title: '筛选器'
}

export type LearningTab = {
  id: string
  kind: 'learning'
  title: string
  courseId?: string
}

export type AppTab = LearningTab | ChartTab | SettingsTab | NewTab | ScreenerTab

const MAX_ALIVE_CHARTS = 5
const DEFAULT_SYMBOL = 'BTCUSDT'
const DEFAULT_TIMEFRAME = '1h'
const DEFAULT_PANE_MODE: ChartPaneMode = 'grid'
const DEFAULT_GRID_LAYOUT = '1x1'

function chartTabTitle(
  symbol: string,
  paneMode: ChartPaneMode,
  gridLayout: string | undefined,
  exchange: ExchangeId,
  product: ProductKind
): string {
  const bits = [symbol]
  if (exchange !== 'binance') bits.push(EXCHANGE_LABEL[exchange])
  if (product !== 'spot') bits.push(PRODUCT_LABEL[product])
  const tag = bits.join('·')
  if (paneMode === 'grid' && gridLayout && gridLayout !== '1x1') {
    return `多图 · ${tag}`
  }
  return tag
}

type TabsState = {
  tabs: AppTab[]
  activeTabId: string | null
  aliveChartIds: string[]
  workspacePath: string | null
}

const state = reactive<TabsState>({
  tabs: [],
  activeTabId: null,
  aliveChartIds: [],
  workspacePath: null
})

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function persist(): void {
  if (!state.workspacePath) return
  requestWorkspaceUiPersist()
}

function exportSession(): { tabs: AppTab[]; activeTabId: string | null } {
  return {
    tabs: state.tabs.map((t) => ({ ...t })),
    activeTabId: state.activeTabId
  }
}

function touchAlive(tabId: string): void {
  const tab = state.tabs.find((item) => item.id === tabId)
  if (!tab || tab.kind !== 'chart') return

  const without = state.aliveChartIds.filter((id) => id !== tabId)
  without.unshift(tabId)

  const stillOpen = new Set(
    state.tabs.filter((item) => item.kind === 'chart').map((item) => item.id)
  )
  state.aliveChartIds = without.filter((id) => stillOpen.has(id)).slice(0, MAX_ALIVE_CHARTS)
}

function ensureNotEmpty(): void {
  if (state.tabs.length === 0) {
    openNewTab({ focus: true, persistNow: false })
  }
}

function setActive(tabId: string): void {
  if (!state.tabs.some((tab) => tab.id === tabId)) return
  state.activeTabId = tabId
  touchAlive(tabId)
  persist()
}

function openNewTab(options: { focus?: boolean; persistNow?: boolean } = {}): string {
  const tab: NewTab = {
    id: newId('newtab'),
    kind: 'newtab',
    title: '新标签页'
  }
  state.tabs = [...state.tabs, tab]
  if (options.focus !== false) state.activeTabId = tab.id
  if (options.persistNow !== false) persist()
  layoutStore.appendLog('打开新标签页')
  return tab.id
}

// A route jump is consumed once, never serialized as part of a restored tab.
const learningTargets = new Map<string, string>()
function takeLearningTarget(id: string) {
  const chapter = learningTargets.get(id)
  learningTargets.delete(id)
  return chapter
}
function openLearning(replaceTabId?: string, book?: { id: string; title: string }, chapter?: string) {
  if (book && chapter) learningTargets.set(book.id, chapter)
  const existing = state.tabs.find(t => t.kind === 'learning' && t.courseId === book?.id)
  const index = state.tabs.findIndex(t => t.kind === 'newtab' && t.id === replaceTabId)
  if (existing) {
    if (!book) learningTargets.set('', 'center')
    if (index >= 0) state.tabs.splice(index, 1)
    setActive(existing.id)
    return
  }
  const tab: LearningTab = {
    kind: 'learning', title: book?.title ?? '教学', courseId: book?.id,
    id: index >= 0 ? state.tabs[index].id : newId('learning')
  }
  if (index >= 0) state.tabs.splice(index, 1, tab)
  else state.tabs.push(tab)
  setActive(tab.id)
}

function tabProduct(tab: ChartTab): ProductKind {
  return normalizeProduct(tab.product ?? tab.market)
}

function tabExchange(tab: ChartTab): ExchangeId {
  return normalizeExchange(tab.exchange)
}

function openChartTab(
  symbol: string,
  options: {
    focus?: boolean
    persistNow?: boolean
    timeframe?: string
    exchange?: ExchangeId
    product?: ProductKind
    /** @deprecated use product */
    market?: ProductKind
    forceNew?: boolean
    replaceTabId?: string
    tabId?: string
    layoutId?: string
    paneMode?: ChartPaneMode
    gridLayout?: string
  } = {}
): string {
  const normalized = symbol.trim().toUpperCase() || DEFAULT_SYMBOL
  const exchange = normalizeExchange(options.exchange ?? 'binance')
  const product = normalizeProduct(options.product ?? options.market ?? 'spot')
  const timeframe = options.timeframe ?? DEFAULT_TIMEFRAME
  const paneMode = options.paneMode ?? DEFAULT_PANE_MODE
  const gridLayout =
    paneMode === 'grid' ? options.gridLayout || DEFAULT_GRID_LAYOUT : undefined

  if (!options.forceNew && !options.replaceTabId && !options.tabId) {
    const existing = state.tabs.find((tab) => {
      if (tab.kind !== 'chart' || tab.symbol !== normalized) return false
      if (tabExchange(tab) !== exchange) return false
      if (tabProduct(tab) !== product) return false
      const mode = tab.paneMode ?? DEFAULT_PANE_MODE
      if (mode !== paneMode) return false
      if (paneMode === 'grid') {
        return (tab.gridLayout || DEFAULT_GRID_LAYOUT) === gridLayout
      }
      return true
    }) as ChartTab | undefined
    if (existing) {
      if (options.focus !== false) setActive(existing.id)
      return existing.id
    }
  }

  const id = options.replaceTabId ?? options.tabId ?? newId('chart')
  const chartTab: ChartTab = {
    id,
    kind: 'chart',
    title: chartTabTitle(normalized, paneMode, gridLayout, exchange, product),
    symbol: normalized,
    exchange,
    product,
    timeframe,
    layoutId: options.layoutId,
    paneMode,
    gridLayout
  }

  if (options.replaceTabId) {
    const exists = state.tabs.some((tab) => tab.id === options.replaceTabId)
    if (exists) {
      state.tabs = state.tabs.map((tab) => (tab.id === options.replaceTabId ? chartTab : tab))
    } else {
      state.tabs = [...state.tabs, chartTab]
    }
  } else {
    state.tabs = [...state.tabs, chartTab]
  }

  if (options.focus !== false) {
    state.activeTabId = chartTab.id
    touchAlive(chartTab.id)
  }
  if (options.persistNow !== false) persist()
  layoutStore.appendLog(`打开图表 Tab ${EXCHANGE_LABEL[exchange]} ${normalized}`)
  return chartTab.id
}

/** Turn a newtab into a chart in place, or open chart and drop the newtab if symbol already open. */
function launchChartFromNewTab(
  newTabId: string,
  symbol = DEFAULT_SYMBOL,
  timeframe = DEFAULT_TIMEFRAME,
  product: ProductKind = 'spot',
  exchange: ExchangeId = 'binance'
): string {
  const normalized = symbol.trim().toUpperCase() || DEFAULT_SYMBOL
  const p = normalizeProduct(product)
  const ex = normalizeExchange(exchange)
  const existing = state.tabs.find(
    (tab) =>
      tab.kind === 'chart' &&
      tab.symbol === normalized &&
      tabProduct(tab) === p &&
      tabExchange(tab) === ex
  ) as ChartTab | undefined

  if (existing) {
    state.tabs = state.tabs.filter((tab) => tab.id !== newTabId)
    state.activeTabId = existing.id
    touchAlive(existing.id)
    persist()
    layoutStore.appendLog(`聚焦已有图表 ${normalized}`)
    return existing.id
  }

  return openChartTab(normalized, {
    forceNew: true,
    replaceTabId: newTabId,
    timeframe,
    product: p,
    exchange: ex,
    paneMode: 'grid',
    gridLayout: '1x1',
    focus: true
  })
}

function openSettingsTab(options: { replaceTabId?: string; focus?: boolean } = {}): string {
  const existing = state.tabs.find((tab) => tab.kind === 'settings')
  if (existing) {
    if (options.replaceTabId && options.replaceTabId !== existing.id) {
      state.tabs = state.tabs.filter((tab) => tab.id !== options.replaceTabId)
    }
    if (options.focus !== false) setActive(existing.id)
    return existing.id
  }

  const tab: SettingsTab = {
    id: options.replaceTabId ?? newId('settings'),
    kind: 'settings',
    title: '设置'
  }

  if (options.replaceTabId) {
    const exists = state.tabs.some((t) => t.id === options.replaceTabId)
    if (exists) {
      state.tabs = state.tabs.map((t) => (t.id === options.replaceTabId ? tab : t))
    } else {
      state.tabs = [...state.tabs, tab]
    }
  } else {
    state.tabs = [...state.tabs, tab]
  }

  if (options.focus !== false) state.activeTabId = tab.id
  persist()
  layoutStore.appendLog('打开设置 Tab')
  return tab.id
}

function openScreenerTab(options: { replaceTabId?: string; focus?: boolean } = {}): string {
  const existing = state.tabs.find((tab) => tab.kind === 'screener')
  if (existing) {
    if (options.replaceTabId && options.replaceTabId !== existing.id) {
      state.tabs = state.tabs.filter((tab) => tab.id !== options.replaceTabId)
    }
    if (options.focus !== false) setActive(existing.id)
    return existing.id
  }

  const tab: ScreenerTab = {
    id: options.replaceTabId ?? newId('screener'),
    kind: 'screener',
    title: '筛选器'
  }

  if (options.replaceTabId) {
    const exists = state.tabs.some((t) => t.id === options.replaceTabId)
    if (exists) {
      state.tabs = state.tabs.map((t) => (t.id === options.replaceTabId ? tab : t))
    } else {
      state.tabs = [...state.tabs, tab]
    }
  } else {
    state.tabs = [...state.tabs, tab]
  }

  if (options.focus !== false) state.activeTabId = tab.id
  persist()
  layoutStore.appendLog('打开筛选器')
  return tab.id
}

/** Open a chart for a symbol from screener (reuse existing chart tab when possible). */
function openChartFromScreener(
  symbol: string,
  product: ProductKind = 'spot',
  exchange: ExchangeId = 'binance',
  timeframe = DEFAULT_TIMEFRAME
): string {
  return openChartTab(symbol, {
    focus: true,
    timeframe,
    product,
    exchange,
    paneMode: 'grid',
    gridLayout: '1x1'
  })
}

function moveTab(tabId: string, toIndex: number): void {
  const from = state.tabs.findIndex((tab) => tab.id === tabId)
  if (from < 0) return
  const next = [...state.tabs]
  const [tab] = next.splice(from, 1)
  const index = Math.max(0, Math.min(toIndex, next.length))
  if (index === from) return
  next.splice(index, 0, tab)
  state.tabs = next
  persist()
}

async function closeTab(tabId: string) {
  const tab = state.tabs.find(t => t.id === tabId)
  if (tab?.kind === 'learning' && tab.courseId && !await flushExercises(tab.courseId)) return false
  const index = state.tabs.findIndex((tab) => tab.id === tabId)
  if (index < 0 || state.tabs[index] !== tab) return false

  const closing = state.tabs[index]
  state.tabs = state.tabs.filter((tab) => tab.id !== tabId)
  state.aliveChartIds = state.aliveChartIds.filter((id) => id !== tabId)

  if (state.activeTabId === tabId) {
    const fallback = state.tabs[index] ?? state.tabs[index - 1] ?? state.tabs[0] ?? null
    state.activeTabId = fallback?.id ?? null
    if (fallback) touchAlive(fallback.id)
  }

  ensureNotEmpty()
  if (state.activeTabId) touchAlive(state.activeTabId)

  persist()
  layoutStore.appendLog(`关闭 Tab ${closing.title}`)
  return true
}

function updateChartSymbol(
  tabId: string,
  symbol: string,
  product?: ProductKind,
  exchange?: ExchangeId
): void {
  const normalized = symbol.trim().toUpperCase()
  state.tabs = state.tabs.map((tab) => {
    if (tab.id !== tabId || tab.kind !== 'chart') return tab
    const paneMode = tab.paneMode ?? DEFAULT_PANE_MODE
    const nextProduct = normalizeProduct(product ?? tabProduct(tab))
    const nextExchange = normalizeExchange(exchange ?? tabExchange(tab))
    const title = chartTabTitle(
      normalized,
      paneMode,
      tab.gridLayout,
      nextExchange,
      nextProduct
    )
    return {
      ...tab,
      symbol: normalized,
      product: nextProduct,
      exchange: nextExchange,
      title
    }
  })
  persist()
}

function updateChartTimeframe(tabId: string, timeframe: string): void {
  state.tabs = state.tabs.map((tab) => {
    if (tab.id !== tabId || tab.kind !== 'chart') return tab
    return { ...tab, timeframe }
  })
  persist()
}

function updateChartLayoutId(tabId: string, layoutId: string | undefined): void {
  state.tabs = state.tabs.map((tab) => {
    if (tab.id !== tabId || tab.kind !== 'chart') return tab
    if (tab.layoutId === layoutId) return tab
    return { ...tab, layoutId }
  })
  persist()
}

function updateChartGridLayout(tabId: string, gridLayout: string): void {
  state.tabs = state.tabs.map((tab) => {
    if (tab.id !== tabId || tab.kind !== 'chart') return tab
    if (tab.gridLayout === gridLayout && tab.paneMode === 'grid') return tab
    const symbol = tab.symbol
    const product = tabProduct(tab)
    const exchange = tabExchange(tab)
    return {
      ...tab,
      gridLayout,
      paneMode: 'grid' as const,
      product,
      exchange,
      title: chartTabTitle(symbol, 'grid', gridLayout, exchange, product)
    }
  })
  persist()
}

function isChartAlive(tabId: string): boolean {
  return state.aliveChartIds.includes(tabId)
}

function bootstrapWorkspace(
  workspacePath: string,
  saved?: { tabs?: unknown[]; activeTabId?: string | null } | null
): void {
  state.workspacePath = workspacePath
  state.tabs = []
  state.activeTabId = null
  state.aliveChartIds = []

  try {
    const tabs = Array.isArray(saved?.tabs)
      ? (saved!.tabs as AppTab[]).filter(isValidTab).map(normalizeTab)
      : []
    if (tabs.length) {
      state.tabs = tabs
      const activeStillThere = tabs.some((tab) => tab.id === saved?.activeTabId)
      state.activeTabId = activeStillThere
        ? (saved!.activeTabId as string)
        : (tabs[0]?.id ?? null)
    }
  } catch {
    // ignore corrupt session
  }

  ensureNotEmpty()
  if (state.activeTabId) touchAlive(state.activeTabId)
}

function clearWorkspaceSession(): void {
  state.workspacePath = null
  state.tabs = []
  state.activeTabId = null
  state.aliveChartIds = []
}

function isValidTab(tab: AppTab): tab is AppTab {
  if (!tab || typeof tab !== 'object' || typeof tab.id !== 'string') return false
  if (tab.kind === 'learning') return typeof tab.title === 'string' &&
    (tab.courseId === undefined || typeof tab.courseId === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(tab.courseId))
  if (tab.kind === 'settings' || tab.kind === 'newtab' || tab.kind === 'screener') return true
  if (tab.kind === 'chart') {
    return typeof tab.symbol === 'string' && tab.symbol.length > 0
  }
  return false
}

function normalizeTab(tab: AppTab): AppTab {
  if (tab.kind === 'newtab') return { ...tab, title: '新标签页' }
  if (tab.kind === 'settings') return { ...tab, title: '设置' }
  if (tab.kind === 'screener') return { ...tab, title: '筛选器' }
  if (tab.kind !== 'chart') return tab
  // Legacy single tabs without paneMode → grid 1x1 so the layout-picker button is available.
  const paneMode: ChartPaneMode =
    tab.paneMode === 'single' ? 'single' : tab.paneMode === 'grid' ? 'grid' : DEFAULT_PANE_MODE
  const gridLayout =
    paneMode === 'grid'
      ? typeof tab.gridLayout === 'string'
        ? tab.gridLayout
        : DEFAULT_GRID_LAYOUT
      : undefined
  const symbol = tab.symbol.toUpperCase()
  const product = tabProduct(tab)
  const exchange = tabExchange(tab)
  return {
    ...tab,
    symbol,
    product,
    exchange,
    title: tab.title || chartTabTitle(symbol, paneMode, gridLayout, exchange, product),
    timeframe: tab.timeframe || DEFAULT_TIMEFRAME,
    layoutId: typeof tab.layoutId === 'string' ? tab.layoutId : undefined,
    paneMode,
    gridLayout
  }
}

const activeTab = computed(() => state.tabs.find((tab) => tab.id === state.activeTabId) ?? null)
const chartTabs = computed(() => state.tabs.filter((tab): tab is ChartTab => tab.kind === 'chart'))
const activeChartSymbol = computed(() => {
  const tab = activeTab.value
  return tab?.kind === 'chart' ? tab.symbol : null
})

export const tabsStore = {
  state: readonly(state),
  activeTab,
  chartTabs,
  activeChartSymbol,
  setActive,
  openLearning, takeLearningTarget,
  openNewTab,
  openChartTab,
  launchChartFromNewTab,
  openSettingsTab,
  openScreenerTab,
  openChartFromScreener,
  closeTab,
  moveTab,
  updateChartSymbol,
  updateChartTimeframe,
  updateChartLayoutId,
  updateChartGridLayout,
  isChartAlive,
  bootstrapWorkspace,
  clearWorkspaceSession,
  exportSession,
  MAX_ALIVE_CHARTS,
  DEFAULT_SYMBOL,
  DEFAULT_TIMEFRAME,
  DEFAULT_PANE_MODE,
  DEFAULT_GRID_LAYOUT
}

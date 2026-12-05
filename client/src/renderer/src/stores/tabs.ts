import { computed, reactive, readonly } from 'vue'
import { layoutStore } from './layout'

export type ChartPaneMode = 'single' | 'grid'

export type ChartTab = {
  id: string
  kind: 'chart'
  title: string
  symbol: string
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

export type AppTab = ChartTab | SettingsTab | NewTab

const MAX_ALIVE_CHARTS = 5
const DEFAULT_SYMBOL = 'BTCUSDT'
const DEFAULT_TIMEFRAME = '1h'
const DEFAULT_PANE_MODE: ChartPaneMode = 'grid'
const DEFAULT_GRID_LAYOUT = '1x1'

function chartTabTitle(symbol: string, paneMode: ChartPaneMode, gridLayout?: string): string {
  if (paneMode === 'grid' && gridLayout && gridLayout !== '1x1') {
    return `多图 · ${symbol}`
  }
  return symbol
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

function storageKey(workspacePath: string): string {
  return `hivelogic.tabs:${workspacePath}`
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function persist(): void {
  if (!state.workspacePath) return
  localStorage.setItem(
    storageKey(state.workspacePath),
    JSON.stringify({
      tabs: state.tabs,
      activeTabId: state.activeTabId
    })
  )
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

function openChartTab(
  symbol: string,
  options: {
    focus?: boolean
    persistNow?: boolean
    timeframe?: string
    forceNew?: boolean
    replaceTabId?: string
    /** Pre-assigned id (e.g. after seeding widget layout storage). */
    tabId?: string
    /** Named layout to open via ChartWidget / Grid LayoutSession after mount. */
    layoutId?: string
    paneMode?: ChartPaneMode
    gridLayout?: string
  } = {}
): string {
  const normalized = symbol.trim().toUpperCase() || DEFAULT_SYMBOL
  const timeframe = options.timeframe ?? DEFAULT_TIMEFRAME
  const paneMode = options.paneMode ?? DEFAULT_PANE_MODE
  const gridLayout =
    paneMode === 'grid' ? options.gridLayout || DEFAULT_GRID_LAYOUT : undefined

  if (!options.forceNew && !options.replaceTabId && !options.tabId) {
    const existing = state.tabs.find((tab) => {
      if (tab.kind !== 'chart' || tab.symbol !== normalized) return false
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
    title: chartTabTitle(normalized, paneMode, gridLayout),
    symbol: normalized,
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
  layoutStore.appendLog(`打开图表 Tab ${normalized}`)
  return chartTab.id
}

/** Turn a newtab into a chart in place, or open chart and drop the newtab if symbol already open. */
function launchChartFromNewTab(
  newTabId: string,
  symbol = DEFAULT_SYMBOL,
  timeframe = DEFAULT_TIMEFRAME
): string {
  const normalized = symbol.trim().toUpperCase() || DEFAULT_SYMBOL
  const existing = state.tabs.find(
    (tab) => tab.kind === 'chart' && tab.symbol === normalized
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
    paneMode: 'grid',
    gridLayout: '1x1',
    focus: true
  })
}

function openSettingsTab(): string {
  const existing = state.tabs.find((tab) => tab.kind === 'settings')
  if (existing) {
    setActive(existing.id)
    return existing.id
  }
  const tab: SettingsTab = {
    id: newId('settings'),
    kind: 'settings',
    title: '设置'
  }
  state.tabs = [...state.tabs, tab]
  state.activeTabId = tab.id
  persist()
  layoutStore.appendLog('打开设置 Tab')
  return tab.id
}

function closeTab(tabId: string): void {
  const index = state.tabs.findIndex((tab) => tab.id === tabId)
  if (index < 0) return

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
}

function updateChartSymbol(tabId: string, symbol: string): void {
  const normalized = symbol.trim().toUpperCase()
  state.tabs = state.tabs.map((tab) => {
    if (tab.id !== tabId || tab.kind !== 'chart') return tab
    const paneMode = tab.paneMode ?? DEFAULT_PANE_MODE
    const title = chartTabTitle(normalized, paneMode, tab.gridLayout)
    return { ...tab, symbol: normalized, title }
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
    return {
      ...tab,
      gridLayout,
      paneMode: 'grid' as const,
      title: chartTabTitle(symbol, 'grid', gridLayout)
    }
  })
  persist()
}

function isChartAlive(tabId: string): boolean {
  return state.aliveChartIds.includes(tabId)
}

function bootstrapWorkspace(workspacePath: string): void {
  persist()
  state.workspacePath = workspacePath
  state.tabs = []
  state.activeTabId = null
  state.aliveChartIds = []

  try {
    const raw = localStorage.getItem(storageKey(workspacePath))
    if (raw) {
      const parsed = JSON.parse(raw) as {
        tabs?: AppTab[]
        activeTabId?: string | null
      }
      const tabs = Array.isArray(parsed.tabs)
        ? parsed.tabs.filter(isValidTab).map(normalizeTab)
        : []
      if (tabs.length) {
        state.tabs = tabs
        const activeStillThere = tabs.some((tab) => tab.id === parsed.activeTabId)
        state.activeTabId = activeStillThere
          ? (parsed.activeTabId as string)
          : (tabs[0]?.id ?? null)
      }
    }
  } catch {
    // ignore corrupt session
  }

  ensureNotEmpty()
  if (state.activeTabId) touchAlive(state.activeTabId)
  persist()
}

function clearWorkspaceSession(): void {
  if (state.workspacePath) persist()
  state.workspacePath = null
  state.tabs = []
  state.activeTabId = null
  state.aliveChartIds = []
}

function isValidTab(tab: AppTab): tab is AppTab {
  if (!tab || typeof tab !== 'object' || typeof tab.id !== 'string') return false
  if (tab.kind === 'settings' || tab.kind === 'newtab') return true
  if (tab.kind === 'chart') {
    return typeof tab.symbol === 'string' && tab.symbol.length > 0
  }
  return false
}

function normalizeTab(tab: AppTab): AppTab {
  if (tab.kind === 'newtab') return { ...tab, title: '新标签页' }
  if (tab.kind === 'settings') return { ...tab, title: '设置' }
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
  return {
    ...tab,
    symbol,
    title: tab.title || chartTabTitle(symbol, paneMode, gridLayout),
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
  openNewTab,
  openChartTab,
  launchChartFromNewTab,
  openSettingsTab,
  closeTab,
  updateChartSymbol,
  updateChartTimeframe,
  updateChartLayoutId,
  updateChartGridLayout,
  isChartAlive,
  bootstrapWorkspace,
  clearWorkspaceSession,
  MAX_ALIVE_CHARTS,
  DEFAULT_SYMBOL,
  DEFAULT_TIMEFRAME,
  DEFAULT_PANE_MODE,
  DEFAULT_GRID_LAYOUT
}

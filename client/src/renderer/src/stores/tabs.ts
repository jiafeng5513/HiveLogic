import { computed, reactive, readonly } from 'vue'
import { layoutStore } from './layout'

export type ChartTab = {
  id: string
  kind: 'chart'
  title: string
  symbol: string
  timeframe: string
}

export type SettingsTab = {
  id: string
  kind: 'settings'
  title: '设置'
}

export type AppTab = ChartTab | SettingsTab

const MAX_ALIVE_CHARTS = 5
const DEFAULT_SYMBOL = 'BTCUSDT'
const DEFAULT_TIMEFRAME = '1h'

type TabsState = {
  tabs: AppTab[]
  activeTabId: string | null
  /** Chart tab ids kept mounted (LRU soft cap). */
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
  const payload = {
    tabs: state.tabs,
    activeTabId: state.activeTabId
  }
  localStorage.setItem(storageKey(state.workspacePath), JSON.stringify(payload))
}

function touchAlive(tabId: string): void {
  const tab = state.tabs.find((item) => item.id === tabId)
  if (!tab || tab.kind !== 'chart') return

  const without = state.aliveChartIds.filter((id) => id !== tabId)
  without.unshift(tabId)

  const stillOpen = new Set(
    state.tabs.filter((item) => item.kind === 'chart').map((item) => item.id)
  )
  const next = without.filter((id) => stillOpen.has(id)).slice(0, MAX_ALIVE_CHARTS)
  state.aliveChartIds = next
}

function ensureActiveChartExists(): void {
  const hasChart = state.tabs.some((tab) => tab.kind === 'chart')
  if (!hasChart) {
    openChartTab(DEFAULT_SYMBOL, { focus: true, persistNow: false })
  }
}

function setActive(tabId: string): void {
  if (!state.tabs.some((tab) => tab.id === tabId)) return
  state.activeTabId = tabId
  touchAlive(tabId)
  persist()
}

function openChartTab(
  symbol: string,
  options: { focus?: boolean; persistNow?: boolean; timeframe?: string } = {}
): string {
  const normalized = symbol.trim().toUpperCase() || DEFAULT_SYMBOL
  const existing = state.tabs.find(
    (tab) => tab.kind === 'chart' && tab.symbol === normalized
  ) as ChartTab | undefined

  if (existing) {
    if (options.focus !== false) setActive(existing.id)
    return existing.id
  }

  const tab: ChartTab = {
    id: newId('chart'),
    kind: 'chart',
    title: normalized,
    symbol: normalized,
    timeframe: options.timeframe ?? DEFAULT_TIMEFRAME
  }
  state.tabs = [...state.tabs, tab]
  if (options.focus !== false) {
    state.activeTabId = tab.id
    touchAlive(tab.id)
  }
  if (options.persistNow !== false) persist()
  layoutStore.appendLog(`打开图表 Tab ${normalized}`)
  return tab.id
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

function addBlankChartTab(): string {
  return openChartTab(DEFAULT_SYMBOL, { focus: true })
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

  if (closing.kind === 'chart') {
    ensureActiveChartExists()
    if (state.activeTabId) touchAlive(state.activeTabId)
  }

  persist()
  layoutStore.appendLog(`关闭 Tab ${closing.title}`)
}

function updateChartSymbol(tabId: string, symbol: string): void {
  const normalized = symbol.trim().toUpperCase()
  state.tabs = state.tabs.map((tab) => {
    if (tab.id !== tabId || tab.kind !== 'chart') return tab
    return { ...tab, symbol: normalized, title: normalized }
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

  ensureActiveChartExists()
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
  if (tab.kind === 'settings') return true
  if (tab.kind === 'chart') {
    return typeof tab.symbol === 'string' && tab.symbol.length > 0
  }
  return false
}

function normalizeTab(tab: AppTab): AppTab {
  if (tab.kind !== 'chart') return tab
  return {
    ...tab,
    symbol: tab.symbol.toUpperCase(),
    title: tab.title || tab.symbol.toUpperCase(),
    timeframe: tab.timeframe || DEFAULT_TIMEFRAME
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
  openChartTab,
  openSettingsTab,
  addBlankChartTab,
  closeTab,
  updateChartSymbol,
  updateChartTimeframe,
  isChartAlive,
  bootstrapWorkspace,
  clearWorkspaceSession,
  MAX_ALIVE_CHARTS
}

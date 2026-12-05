import { computed, reactive, readonly } from 'vue'
import type { LayoutStorage, SavedLayout, SavedLayoutSummary } from '@tradecanvas/chart/widget'
import { layoutStore } from './layout'
import { tabsStore } from './tabs'

export type ChartLayout = {
  id: string
  name: string
  symbol: string
  timeframe: string
  updatedAt: number
  /** TradeCanvas SavedLayout.content (WidgetLayoutContent JSON). */
  content?: string | null
  kind?: 'chart' | 'grid'
  builtIn?: boolean
  starred?: boolean
}

const BUILTIN_BLANK: ChartLayout = {
  id: 'builtin-blank-single',
  name: '空白单图',
  symbol: 'BTCUSDT',
  timeframe: '1h',
  updatedAt: 0,
  builtIn: true,
  kind: 'chart',
  content: null
}

type LayoutsState = {
  workspacePath: string | null
  userLayouts: ChartLayout[]
}

const state = reactive<LayoutsState>({
  workspacePath: null,
  userLayouts: []
})

function storageKey(workspacePath: string): string {
  return `hivelogic.layouts:${workspacePath}`
}

function persist(): void {
  if (!state.workspacePath) return
  localStorage.setItem(storageKey(state.workspacePath), JSON.stringify(state.userLayouts))
}

function normalizeLoaded(item: ChartLayout): ChartLayout | null {
  if (!item || typeof item.id !== 'string' || typeof item.name !== 'string') return null
  // Drop legacy widgetSnapshot-only payloads; keep row so user can delete, but no content.
  const content =
    typeof item.content === 'string' && item.content.length > 0 ? item.content : null
  return {
    id: item.id,
    name: item.name,
    symbol: (item.symbol || 'BTCUSDT').toUpperCase(),
    timeframe: item.timeframe || '1h',
    updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
    content,
    kind: item.kind === 'grid' ? 'grid' : 'chart',
    starred: Boolean(item.starred)
  }
}

function bootstrapWorkspace(workspacePath: string): void {
  state.workspacePath = workspacePath
  state.userLayouts = []
  try {
    const raw = localStorage.getItem(storageKey(workspacePath))
    if (!raw) return
    const parsed = JSON.parse(raw) as ChartLayout[]
    if (!Array.isArray(parsed)) return
    state.userLayouts = parsed
      .map(normalizeLoaded)
      .filter((item): item is ChartLayout => item != null)
  } catch {
    // ignore
  }
}

function clearWorkspace(): void {
  if (state.workspacePath) persist()
  state.workspacePath = null
  state.userLayouts = []
}

function renameLayout(id: string, name: string): void {
  if (id.startsWith('builtin-')) return
  const next = name.trim()
  if (!next) return
  state.userLayouts = state.userLayouts.map((item) =>
    item.id === id ? { ...item, name: next, updatedAt: Date.now() } : item
  )
  persist()
}

function toggleStar(id: string): void {
  if (id.startsWith('builtin-')) return
  state.userLayouts = state.userLayouts.map((item) =>
    item.id === id ? { ...item, starred: !item.starred, updatedAt: Date.now() } : item
  )
  persist()
}

function removeLayout(id: string): void {
  if (id.startsWith('builtin-')) return
  const existed = state.userLayouts.some((item) => item.id === id)
  state.userLayouts = state.userLayouts.filter((item) => item.id !== id)
  if (existed) {
    persist()
    layoutStore.appendLog('已删除布局')
  }
}

function getLayout(id: string): ChartLayout | undefined {
  if (id === BUILTIN_BLANK.id) return BUILTIN_BLANK
  return state.userLayouts.find((item) => item.id === id)
}

/** Upsert from TradeCanvas LayoutStorage.save (preserves starred). */
function upsertSavedLayout(layout: SavedLayout): void {
  if (layout.id.startsWith('builtin-')) return
  const existing = state.userLayouts.find((item) => item.id === layout.id)
  const item: ChartLayout = {
    id: layout.id,
    name: layout.name.trim() || '未命名布局',
    symbol: (layout.symbol || 'BTCUSDT').toUpperCase(),
    timeframe: layout.timeframe || '1h',
    updatedAt: layout.updatedAt || Date.now(),
    content: layout.content,
    kind: layout.kind === 'grid' ? 'grid' : 'chart',
    starred: existing?.starred ?? false
  }
  state.userLayouts = [item, ...state.userLayouts.filter((row) => row.id !== item.id)].sort(
    (a, b) => b.updatedAt - a.updatedAt
  )
  persist()
}

function listSummaries(kind = 'chart'): SavedLayoutSummary[] {
  return state.userLayouts
    .filter(
      (item) =>
        (item.kind ?? 'chart') === kind &&
        typeof item.content === 'string' &&
        item.content.length > 0
    )
    .map((item) => ({
      id: item.id,
      name: item.name,
      symbol: item.symbol,
      timeframe: item.timeframe,
      updatedAt: item.updatedAt,
      kind: item.kind ?? 'chart'
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

function loadSavedLayout(id: string): SavedLayout | null {
  const item = state.userLayouts.find((row) => row.id === id)
  if (!item || typeof item.content !== 'string' || !item.content) return null
  return {
    id: item.id,
    name: item.name,
    symbol: item.symbol,
    timeframe: item.timeframe,
    updatedAt: item.updatedAt,
    kind: item.kind ?? 'chart',
    content: item.content
  }
}

/** Clone a layout into a new chart tab; ChartPanel opens layoutId via LayoutSession. */
function cloneLayout(layoutId: string): string | null {
  const layout = getLayout(layoutId)
  if (!layout) return null

  const hasContent = typeof layout.content === 'string' && layout.content.length > 0
  const tabId = tabsStore.openChartTab(layout.symbol, {
    focus: true,
    forceNew: true,
    timeframe: layout.timeframe,
    layoutId: !layout.builtIn && hasContent ? layout.id : undefined
  })
  layoutStore.appendLog(`已从布局「${layout.name}」创建图表`)
  return tabId
}

const allLayouts = computed(() => {
  const starred = state.userLayouts.filter((item) => item.starred)
  const rest = state.userLayouts.filter((item) => !item.starred)
  return [BUILTIN_BLANK, ...starred, ...rest]
})

export const layoutsStore = {
  state: readonly(state),
  allLayouts,
  BUILTIN_BLANK,
  bootstrapWorkspace,
  clearWorkspace,
  renameLayout,
  toggleStar,
  removeLayout,
  getLayout,
  upsertSavedLayout,
  listSummaries,
  loadSavedLayout,
  cloneLayout
}

/** Shared LayoutStorage for all ChartWidgets in this workspace. */
export const workspaceLayoutStorage: LayoutStorage = {
  list(): SavedLayoutSummary[] {
    return layoutsStore.listSummaries('chart')
  },
  load(id: string): SavedLayout | null {
    return layoutsStore.loadSavedLayout(id)
  },
  save(layout: SavedLayout): void {
    layoutsStore.upsertSavedLayout(layout)
    layoutStore.appendLog(`已保存布局「${layout.name}」`)
  },
  remove(id: string): void {
    layoutsStore.removeLayout(id)
  }
}

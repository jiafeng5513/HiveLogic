import { computed, reactive, readonly } from 'vue'
import { layoutStore } from './layout'
import { tabsStore } from './tabs'

export type ChartLayout = {
  id: string
  name: string
  symbol: string
  timeframe: string
  updatedAt: number
  builtIn?: boolean
}

const BUILTIN_BLANK: ChartLayout = {
  id: 'builtin-blank-single',
  name: '空白单图',
  symbol: 'BTCUSDT',
  timeframe: '1h',
  updatedAt: 0,
  builtIn: true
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

function bootstrapWorkspace(workspacePath: string): void {
  state.workspacePath = workspacePath
  state.userLayouts = []
  try {
    const raw = localStorage.getItem(storageKey(workspacePath))
    if (!raw) return
    const parsed = JSON.parse(raw) as ChartLayout[]
    if (Array.isArray(parsed)) {
      state.userLayouts = parsed.filter(
        (item) => item && typeof item.id === 'string' && typeof item.name === 'string'
      )
    }
  } catch {
    // ignore
  }
}

function clearWorkspace(): void {
  if (state.workspacePath) persist()
  state.workspacePath = null
  state.userLayouts = []
}

function newId(): string {
  return `layout-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

/** Save a named layout from explicit fields (M2: from active chart or defaults). */
function saveLayout(input: {
  name: string
  symbol: string
  timeframe: string
}): ChartLayout {
  const item: ChartLayout = {
    id: newId(),
    name: input.name.trim() || '未命名布局',
    symbol: input.symbol.toUpperCase(),
    timeframe: input.timeframe || '1h',
    updatedAt: Date.now()
  }
  state.userLayouts = [item, ...state.userLayouts]
  persist()
  layoutStore.appendLog(`已保存布局「${item.name}」`)
  return item
}

function removeLayout(id: string): void {
  if (id.startsWith('builtin-')) return
  state.userLayouts = state.userLayouts.filter((item) => item.id !== id)
  persist()
}

function getLayout(id: string): ChartLayout | undefined {
  if (id === BUILTIN_BLANK.id) return BUILTIN_BLANK
  return state.userLayouts.find((item) => item.id === id)
}

/** Clone a layout into a new chart tab. */
function cloneLayout(layoutId: string): string | null {
  const layout = getLayout(layoutId)
  if (!layout) return null
  const tabId = tabsStore.openChartTab(layout.symbol, {
    focus: true,
    forceNew: true,
    timeframe: layout.timeframe
  })
  layoutStore.appendLog(`已从布局「${layout.name}」创建图表`)
  return tabId
}

const allLayouts = computed(() => [BUILTIN_BLANK, ...state.userLayouts])

export const layoutsStore = {
  state: readonly(state),
  allLayouts,
  BUILTIN_BLANK,
  bootstrapWorkspace,
  clearWorkspace,
  saveLayout,
  removeLayout,
  getLayout,
  cloneLayout
}

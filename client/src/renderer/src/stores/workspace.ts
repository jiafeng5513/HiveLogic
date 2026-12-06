import { computed, reactive, readonly } from 'vue'
import type { IndicatorFile, WorkspaceResult } from '../../../shared/ipc'
import { tabsStore } from './tabs'
import { layoutsStore } from './layouts'

const RECENT_KEY = 'hivelogic.recentWorkspaces'
const LAST_KEY = 'hivelogic.lastWorkspace'
const MAX_RECENT = 8

type WorkspaceState = {
  current: WorkspaceResult | null
  recent: WorkspaceResult[]
  indicators: IndicatorFile[]
  activeIndicatorPath: string | null
  pythonStatus: 'stopped' | 'running'
}

const state = reactive<WorkspaceState>({
  current: null,
  recent: loadRecent(),
  indicators: [],
  activeIndicatorPath: null,
  pythonStatus: 'stopped'
})

function loadRecent(): WorkspaceResult[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as WorkspaceResult[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function persistRecent(): void {
  localStorage.setItem(RECENT_KEY, JSON.stringify(state.recent.slice(0, MAX_RECENT)))
}

function remember(ws: WorkspaceResult): void {
  state.recent = [ws, ...state.recent.filter((item) => item.path !== ws.path)].slice(0, MAX_RECENT)
  localStorage.setItem(LAST_KEY, JSON.stringify(ws))
  persistRecent()
}

async function refreshIndicators(): Promise<void> {
  if (!state.current) {
    state.indicators = []
    state.activeIndicatorPath = null
    return
  }
  state.indicators = await window.api.listIndicators(state.current.path)
  if (
    !state.activeIndicatorPath ||
    !state.indicators.some((item) => item.path === state.activeIndicatorPath)
  ) {
    state.activeIndicatorPath = state.indicators[0]?.path ?? null
  }
}

async function openWorkspace(ws: WorkspaceResult): Promise<void> {
  state.current = ws
  remember(ws)
  await window.api.ensureDemoIndicator(ws.path)
  await refreshIndicators()
  layoutsStore.bootstrapWorkspace(ws.path)
  tabsStore.bootstrapWorkspace(ws.path)
}

async function pickOpen(): Promise<boolean> {
  const ws = await window.api.openWorkspace()
  if (!ws) return false
  await openWorkspace(ws)
  return true
}

async function pickCreate(): Promise<boolean> {
  const ws = await window.api.createWorkspace()
  if (!ws) return false
  await openWorkspace(ws)
  return true
}

function closeWorkspace(): void {
  tabsStore.clearWorkspaceSession()
  layoutsStore.clearWorkspace()
  state.current = null
  state.indicators = []
  state.activeIndicatorPath = null
  localStorage.removeItem(LAST_KEY)
}

async function openDefaultIfAvailable(): Promise<boolean> {
  const ws = await window.api.getDefaultWorkspace()
  if (!ws) return false
  await openWorkspace(ws)
  return true
}

async function restoreLast(): Promise<void> {
  // Dev / CI / HIVELOGIC_WORKSPACE: always prefer the bundled (or env) workspace so
  // npm run dev lands on repo `workspace/` instead of a stale last-used path.
  try {
    if (await openDefaultIfAvailable()) return
  } catch {
    // fall through to last-used (release / missing template)
  }

  try {
    const raw = localStorage.getItem(LAST_KEY)
    if (!raw) return
    const ws = JSON.parse(raw) as WorkspaceResult
    if (!ws?.path) return
    const exists = await window.api.workspaceExists(ws.path)
    if (!exists) {
      localStorage.removeItem(LAST_KEY)
      state.recent = state.recent.filter((item) => item.path !== ws.path)
      persistRecent()
      return
    }
    await openWorkspace(ws)
  } catch {
    // ignore corrupt local state
  }
}

function setActiveIndicator(path: string): void {
  state.activeIndicatorPath = path
}

const workspaceName = computed(() => state.current?.name ?? '未打开工作区')
const workspacePath = computed(() => state.current?.path ?? '')

export const workspaceStore = {
  state: readonly(state),
  workspaceName,
  workspacePath,
  pickOpen,
  pickCreate,
  openWorkspace,
  closeWorkspace,
  restoreLast,
  refreshIndicators,
  setActiveIndicator
}

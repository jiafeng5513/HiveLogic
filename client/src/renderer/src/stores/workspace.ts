import { computed, reactive, readonly } from 'vue'
import { flushExercises } from '../learning/exerciseSession'
import type {
  IndicatorFile,
  PythonRuntimeStatus,
  StrategyFile,
  WorkspaceResult,
  WorkspaceTreeNode
} from '../../../shared/ipc'
import { exportDockLayout, hydrateDockLayout } from './dockLayout'
import { exportScripts, hydrateScripts, relocateScripts } from './scriptSettings'
import { setLanguageRoot } from './language'
import { fromWorkspaceRelative } from '../utils/workspacePaths'
import { movedFiles, resetPlacement } from '../components/dock/placement'
import { tabsStore } from './tabs'
import { layoutsStore } from './layouts'
import { layoutStore } from './layout'
import { ideDockStore } from './ideDock'
import { leftDockStore } from './leftDock'
import { chartStore } from './chart'
import { exportGridTracks, hydrateGridTracks } from '../utils/gridTrackResize'
import { unloadPythonIndicator, invalidateSources } from '../python/orchestrator'
import {
  clearMigratedLocalStorageKeys,
  clearWorkspaceUiPersist,
  configureWorkspaceUiPersist,
  enabledIndicatorsToAbsolute,
  enabledIndicatorsToRelative,
  flushWorkspaceUiPersist,
  LOCAL_CONFIG_VERSION,
  migrateFromLocalStorage,
  readWorkspaceLocalFile,
  requestWorkspaceUiPersist,
  rewriteIdeDockPaths,
  withUiPersistSuppressed,
  type WorkspaceLocalFile
} from '../utils/workspaceUiPersist'

import { openLocation, pendingLocation, recordDeparture, relocateHistory, resetNavigation, travel, type Location } from './editorNavigation'
import { previewTabs, modified, canCloseDocuments, onEditorSave } from './editorDocuments'

onEditorSave(path => {
  layoutStore.appendLog('已保存 ' + path)
  if (path.endsWith('.py') && (isUnderDir(path, 'indicators') || isUnderDir(path, 'library')))
    invalidateSources()
})

const RECENT_KEY = 'hivelogic.recentWorkspaces'
const LAST_KEY = 'hivelogic.lastWorkspace'
const MAX_RECENT = 8

type WorkspaceState = {
  current: WorkspaceResult | null
  recent: WorkspaceResult[]
  indicators: IndicatorFile[]
  strategies: StrategyFile[]
  workspaceTree: WorkspaceTreeNode[]
  /** Open Monaco tab paths (MRU order preserved; active is activeEditorPath). */
  editorTabs: string[]
  /** Monaco buffer path (any workspace text file). */
  activeEditorPath: string | null
  /** Python indicator script focused for editing / params. */
  revealIndicator: string | null
  activeIndicatorPath: string | null
  /** Indicator scripts currently enabled on charts (capsule switches). */
  enabledIndicatorPaths: string[]
  changedFiles: string[]
  activeFileEpoch: number
  pythonStatus: PythonRuntimeStatus
  pythonPort: number | null
  pythonLastError: string | null
  pythonCalculateCount: number
}

/** True after local.json contained enabledIndicators, or the user toggled a switch. */
let enabledIndicatorsSpecified = false

function persistEnabledIndicators(_paths: string[]): void {
  enabledIndicatorsSpecified = true
  requestWorkspaceUiPersist()
}

export const learningRoot = reactive({ path: '' })
const state = reactive<WorkspaceState>({
  current: null,
  recent: loadRecent(),
  indicators: [],
  strategies: [],
  workspaceTree: [],
  editorTabs: [],
  activeEditorPath: null,
  revealIndicator: null,
  activeIndicatorPath: null,
  enabledIndicatorPaths: [],
  activeFileEpoch: 0,
  changedFiles: [],
  pythonStatus: 'stopped',
  pythonPort: null,
  pythonLastError: null,
  pythonCalculateCount: 0
})

function buildLocalPayload(): WorkspaceLocalFile {
  const root = state.current?.path
  const { normal: ideRaw, full } = ideDockStore.exportLayouts()
  return {
    version: LOCAL_CONFIG_VERSION,
    workbench: layoutStore.exportWorkbench(),
    dock: exportDockLayout(root ?? ''),
    leftDockTree: leftDockStore.exportTree(),
    problemsDock: true,
    expandedDockTree: root && full ? rewriteIdeDockPaths(full, root, 'toRel') : undefined,
    ideDockTree: root && ideRaw ? rewriteIdeDockPaths(ideRaw, root, 'toRel') : ideRaw,
    tabs: tabsStore.exportSession(),
    chartLayouts: layoutsStore.exportUserLayouts(),
    scripts: exportScripts(),
    enabledIndicators: root
      ? enabledIndicatorsToRelative(root, state.enabledIndicatorPaths)
      : state.enabledIndicatorPaths,
    watchlist: chartStore.exportWatchlist(),
    gridTracks: exportGridTracks()
  }
}

function applyLocalConfig(root: string, data: WorkspaceLocalFile | null): void {
  withUiPersistSuppressed(() => {
    resetPlacement()
    resetNavigation()
    hydrateScripts(data?.scripts)
    layoutStore.hydrateWorkbench(data?.workbench ?? null)
    if (data?.leftDockTree != null) leftDockStore.hydrateFromDisk(data.leftDockTree)
    else leftDockStore.resetForWorkspace()

    if (data?.ideDockTree !== undefined) {
      ideDockStore.hydrateFromDisk(data.ideDockTree)
    } else {
      ideDockStore.resetForWorkspace()
    }

    if (data?.expandedDockTree)
      ideDockStore.restoreExpanded(rewriteIdeDockPaths(data.expandedDockTree, root, 'toAbs'))
    if (!data?.problemsDock) ideDockStore.addProblemsToLayouts()
    hydrateDockLayout(data?.dock)
    layoutsStore.bootstrapWorkspace(root, data?.chartLayouts ?? null)
    tabsStore.bootstrapWorkspace(root, data?.tabs ?? null)

    enabledIndicatorsSpecified = Array.isArray(data?.enabledIndicators)
    state.enabledIndicatorPaths = enabledIndicatorsToAbsolute(
      root,
      data?.enabledIndicators ?? []
    )

    if (Array.isArray(data?.watchlist)) {
      chartStore.setWatchlist(data.watchlist)
    }
    hydrateGridTracks(data?.gridTracks)

    // Sync editor MRU from dock open files
    const openFiles = ideDockStore.listOpenEditorPaths().filter((p) => !!p)
    state.editorTabs = openFiles
    const dockActive = ideDockStore.getActiveEditorPath()
    state.activeEditorPath =
      dockActive && dockActive.length > 0
        ? dockActive
        : (openFiles[openFiles.length - 1] ?? null)
  })
}

let unsubscribePython: (() => void) | null = null
let unsubscribeIndicatorWatch: (() => void) | null = null
let pythonBootstrapped = false

function normPath(p: string): string {
  return p.replace(/\\/g, '/').toLowerCase()
}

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

function isUnderDir(filePath: string, dirName: string): boolean {
  const n = normPath(filePath)
  return !!state.current && n.startsWith(normPath(state.current.path).replace(/\/$/, '') + '/' + dirName + '/')
}

let listGeneration = 0
async function refreshWorkspaceLists(initial = false): Promise<void> {
  if (!state.current) {
    state.indicators = []
    state.strategies = []
    state.workspaceTree = []
    state.editorTabs = []
    state.activeIndicatorPath = null
    state.activeEditorPath = null
    return
  }
  const root = state.current.path
  const generation = ++listGeneration
  const [indicators, strategies, tree] = await Promise.all([
    window.api.listIndicators(root),
    window.api.listStrategies(root),
    window.api.listWorkspaceTree(root)
  ])
  if (state.current?.path !== root || generation !== listGeneration) return
  state.indicators = indicators
  state.strategies = strategies
  state.workspaceTree = tree

  if (
    !state.activeIndicatorPath ||
    !state.indicators.some((item) => item.path === state.activeIndicatorPath)
  ) {
    state.activeIndicatorPath = state.indicators[0]?.path ?? null
  }

  const known = new Set(state.indicators.map((item) => normPath(item.path)))
  for (const path of state.enabledIndicatorPaths) if (!known.has(normPath(path))) unloadPythonIndicator(path)
  let enabled = state.enabledIndicatorPaths.filter((p) => known.has(normPath(p)))
  // 只有从未写入过 enabledIndicators 时才默认启用一个。用户显式关掉全部（[]）必须保留。
  if (
    initial && !enabledIndicatorsSpecified &&
    !enabled.length &&
    state.activeIndicatorPath &&
    known.has(normPath(state.activeIndicatorPath))
  ) {
    enabled = [state.activeIndicatorPath]
    enabledIndicatorsSpecified = true
  }
  if (
    enabled.length !== state.enabledIndicatorPaths.length ||
    enabled.some((p, i) => p !== state.enabledIndicatorPaths[i])
  ) {
    state.enabledIndicatorPaths = enabled
    persistEnabledIndicators(enabled)
  }
  // Do not auto-open an editor tab here — closing the last tab must stay closed
  // even if refresh runs (file-tree toggle, fs-watch, etc.).
}

/** @deprecated use refreshWorkspaceLists */
async function refreshIndicators(): Promise<void> {
  await refreshWorkspaceLists()
}

async function startIndicatorWatch(workspacePath: string): Promise<void> {
  unsubscribeIndicatorWatch?.()
  unsubscribeIndicatorWatch = null
  try {
    await window.api.watchIndicators(workspacePath)
    if (state.current?.path === workspacePath) setLanguageRoot(workspacePath)
  } catch (error) {
    layoutStore.appendLog(`[watch] 启动失败: ${String(error)}`)
    return
  }
  let timer: number | undefined
  const changes = new Set<string>()
  const stop = window.api.onIndicatorFileChanged(({ path, event }) => {
    changes.add(path)
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      if (workspacePath !== state.current?.path) return
      void refreshWorkspaceLists()
      state.changedFiles = [...changes]
      changes.clear()
      state.activeFileEpoch++
    }, 160)
    // Directory moves can generate a single tree event with no child filenames.
    const root = normPath(workspacePath).replace(/\/$/, '')
    if (isUnderDir(path, 'indicators') || isUnderDir(path, 'library') ||
        (event === 'tree' && normPath(path) === root + '/library')) invalidateSources()
  })
  unsubscribeIndicatorWatch = () => { window.clearTimeout(timer); stop() }
}

async function fileAction(action: import('../../../shared/ipc').FileAction) {
  const root = state.current?.path
  if (!root) return
  const source = fromWorkspaceRelative(root, action.path)
  const under = (p: string) => p === source || p.startsWith(source + (source.includes('\\') ? '\\' : '/'))
  const open = ideDockStore.listOpenEditorPaths()
  if (action.op === 'trash' && open.some(p => under(p) && modified(p)))
    throw new Error('请先保存或关闭待删除的文件及其中的草稿')
  const target = action.op === 'move' ? fromWorkspaceRelative(root, action.target) : ''
  if (target && open.some(p => p === target || normPath(p).startsWith(normPath(target) + '/')))
    throw new Error('目标位置有打开的文档，请先关闭')
  await window.api.workspaceFile(root, action)
  if (root !== state.current?.path || action.op === 'show') return
  if (action.op === 'move' || action.op === 'trash')
    relocateScripts(action.path, action.op === 'move' ? action.target : undefined)
  if (target || action.op === 'trash') relocateHistory(under, source, target)
  if (target) {
    const remap = (path: string) => under(path) ? target + path.slice(source.length) : path
    for (const path of open.filter(under)) {
      previewTabs.delete(ideDockStore.fileTabId(path))
      movedFiles.set(ideDockStore.fileTabId(remap(path)), ideDockStore.fileTabId(path))
      ideDockStore.moveEditor(path, remap(path))
    }
    state.editorTabs = state.editorTabs.map(remap)
    if (state.activeEditorPath) state.activeEditorPath = remap(state.activeEditorPath)
    if (state.activeIndicatorPath) state.activeIndicatorPath = remap(state.activeIndicatorPath)
    for (const path of state.enabledIndicatorPaths.filter(under)) unloadPythonIndicator(path)
    state.enabledIndicatorPaths = state.enabledIndicatorPaths.map(remap)
    persistEnabledIndicators(state.enabledIndicatorPaths)
  }
  if (action.op === 'trash') for (const path of open.filter(under)) closeEditorTab(path)
  if (action.op === 'file') openEditorFile(source)
  await refreshWorkspaceLists()
  if (target || action.op === 'trash') invalidateSources()
}

let openGeneration = 0
async function openWorkspace(ws: WorkspaceResult): Promise<void> {
  const token = ++openGeneration
  if (state.current?.path === ws.path) return
  await window.api.ensureDemoIndicator(ws.path)

  let disk = await readWorkspaceLocalFile(ws.path)
  let migrated = false
  if (!disk) {
    disk = migrateFromLocalStorage(ws.path)
    migrated = !!disk
  }

  if (disk?.ideDockTree) {
    const tree = rewriteIdeDockPaths(disk.ideDockTree, ws.path, 'toAbs')
    disk.ideDockTree = await ideDockStore.checkedTree(tree)
  }
  if (token !== openGeneration) return
  if (state.current) await flushWorkspaceUiPersist()
  if (state.current && !await flushExercises()) return
  if (token !== openGeneration) return
  if (state.current && !canCloseDocuments()) return
  clearWorkspaceUiPersist()
  setLanguageRoot('')
  learningRoot.path = ''
  state.revealIndicator = null
  state.current = ws
  remember(ws)
  configureWorkspaceUiPersist(ws.path, buildLocalPayload)
  applyLocalConfig(ws.path, disk)

  await refreshWorkspaceLists(true)
  if (token !== openGeneration) return
  // Chart indicator can be active without forcing an IdeDock editor tab.
  if (!state.activeEditorPath && state.activeIndicatorPath) {
    syncActiveEditor(state.activeIndicatorPath)
  }

  if (migrated) {
    await flushWorkspaceUiPersist()
    clearMigratedLocalStorageKeys(ws.path)
  } else {
    // Ensure local.json exists even when defaults were used.
    requestWorkspaceUiPersist()
  }

  await startIndicatorWatch(ws.path)
  if (token === openGeneration) learningRoot.path = ws.path
}

async function pickOpen(): Promise<boolean> {
  const ws = await window.api.openWorkspace()
  if (!ws) return false
  await openWorkspace(ws)
  return state.current?.path === ws.path
}

async function pickCreate(): Promise<boolean> {
  const ws = await window.api.createWorkspace()
  if (!ws) return false
  await openWorkspace(ws)
  return state.current?.path === ws.path
}

async function closeWorkspace(): Promise<void> {
  const generation = openGeneration
  if (!await flushExercises() || generation !== openGeneration) return
  if (!canCloseDocuments()) return
  learningRoot.path = ''
  openGeneration++
  unsubscribeIndicatorWatch?.()
  unsubscribeIndicatorWatch = null
  void window.api.unwatchIndicators().catch(() => undefined)
  void flushWorkspaceUiPersist()
  clearWorkspaceUiPersist()
  resetPlacement()
  resetNavigation()
  hydrateDockLayout()
  tabsStore.clearWorkspaceSession()
  layoutsStore.clearWorkspace()
  withUiPersistSuppressed(() => {
    layoutStore.resetWorkbenchForWorkspace()
    leftDockStore.resetForWorkspace()
    ideDockStore.resetForWorkspace()
  })
  setLanguageRoot('')
  state.current = null
  state.indicators = []
  state.strategies = []
  state.workspaceTree = []
  state.editorTabs = []
  state.activeIndicatorPath = null
  state.activeEditorPath = null
  state.enabledIndicatorPaths = []
  localStorage.removeItem(LAST_KEY)
}

async function openDefaultIfAvailable(): Promise<boolean> {
  const ws = await window.api.getDefaultWorkspace()
  if (!ws) return false
  await openWorkspace(ws)
  return state.current?.path === ws.path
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

function basename(path: string): string {
  const n = path.replace(/\\/g, '/')
  const i = n.lastIndexOf('/')
  return i >= 0 ? n.slice(i + 1) : n
}

let revealTimer: ReturnType<typeof setTimeout> | undefined

function revealExtractedIndicator(name: string): void {
  clearTimeout(revealTimer)
  state.revealIndicator = name
  layoutStore.ensureLeftOpen()
  leftDockStore.openBuiltin('indicators')
  revealTimer = setTimeout(() => { state.revealIndicator = null }, 4500)
  void refreshWorkspaceLists().catch(error => layoutStore.appendLog('[indicators] ' + String(error)))
}

function setActiveIndicator(path: string): void {
  state.activeIndicatorPath = path
  openEditorFile(path)
}

function isIndicatorEnabled(path: string): boolean {
  const n = normPath(path)
  return state.enabledIndicatorPaths.some((p) => normPath(p) === n)
}

function setIndicatorEnabled(path: string, enabled: boolean): void {
  const n = normPath(path)
  const without = state.enabledIndicatorPaths.filter((p) => normPath(p) !== n)
  const next = enabled ? [...without, path] : without
  state.enabledIndicatorPaths = next
  persistEnabledIndicators(next)
  if (enabled) state.activeIndicatorPath = path
}

function toggleIndicatorEnabled(path: string): boolean {
  const next = !isIndicatorEnabled(path)
  setIndicatorEnabled(path, next)
  return next
}

/** Sync workspace active path/tabs without touching the IdeDock tree. */
function syncActiveEditor(path: string): void {
  if (path !== state.activeEditorPath) {
    recordDeparture(state.activeEditorPath)
    pendingLocation.value = undefined
  }
  setCurrentEditor(path)
}

function setCurrentEditor(path: string) {
  state.activeEditorPath = path
  if (!state.editorTabs.some((p) => normPath(p) === normPath(path))) {
    state.editorTabs = [...state.editorTabs, path]
  }
  if (isUnderDir(path, 'indicators') && path.toLowerCase().endsWith('.py')) {
    state.activeIndicatorPath = path
  }
}

function navigate(location: Location, restoring = false): void {
  const current = state.activeEditorPath
  if (!restoring && (current !== location.path || location.line)) recordDeparture(current)
  setCurrentEditor(location.path)
  const { main, replaced } = openLocation(location, current)
  if (replaced) forgetEditorTab(replaced)
  if (!main) layoutStore.ensureRightOpen()
}

function openEditorFile(path: string): void {
  const right = ideDockStore.opensOnRight(ideDockStore.fileTabId(path))
  syncActiveEditor(path)
  ideDockStore.openFileTab(path)
  if (right) layoutStore.ensureRightOpen()
}

/** Drop a file from workspace tab list only (IdeDock already removed its tab). */
function forgetEditorTab(path: string): void {
  previewTabs.delete(ideDockStore.fileTabId(path))
  if (pendingLocation.value?.path === path) pendingLocation.value = undefined
  const next = state.editorTabs.filter((p) => normPath(p) !== normPath(path))
  state.editorTabs = next
  if (state.activeEditorPath && normPath(state.activeEditorPath) === normPath(path)) {
    const dockActive = ideDockStore.getActiveEditorPath()
    state.activeEditorPath = dockActive ?? next[next.length - 1] ?? null
  }
}

function closeEditorTab(path: string): void {
  if (!canCloseDocuments(path)) return
  forgetEditorTab(path)
  const tabId = ideDockStore.fileTabId(path)
  for (const leaf of ideDockStore.collectLeaves()) {
    if (leaf.tabs.some((t) => t.id === tabId)) {
      ideDockStore.closeTab(leaf.id, tabId)
      break
    }
  }
  if (ideDockStore.isEmpty()) layoutStore.closeRightToEmpty()
}

function editorTabLabel(path: string): string {
  return basename(path)
}

function applyPythonStatus(payload: {
  status: PythonRuntimeStatus
  port: number
  pid: number | null
  lastError: string | null
  calculateCount: number
}): void {
  const prev = state.pythonStatus
  state.pythonStatus = payload.status
  state.pythonPort = payload.port
  state.pythonLastError = payload.lastError
  state.pythonCalculateCount = payload.calculateCount
  if (payload.status !== prev) {
    if (payload.status === 'running') {
      layoutStore.appendLog(`[python] 运行中 · port ${payload.port}`)
    } else if (payload.status === 'error') {
      layoutStore.appendLog(`[python] 错误: ${payload.lastError || 'unknown'}`)
    } else if (payload.status === 'stopped') {
      layoutStore.appendLog('[python] 已停止')
    } else if (payload.status === 'starting') {
      layoutStore.appendLog('[python] 启动中…')
    }
  }
}

async function bootstrapPythonStatus(): Promise<void> {
  if (pythonBootstrapped) return
  pythonBootstrapped = true
  unsubscribePython?.()
  unsubscribePython = window.api.onPythonStatus((status) => {
    applyPythonStatus(status)
  })
  try {
    applyPythonStatus(await window.api.pythonGetStatus())
  } catch (error) {
    layoutStore.appendLog(`[python] 状态读取失败: ${String(error)}`)
  }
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
  revealExtractedIndicator,
  refreshIndicators,
  fileAction,
  refreshWorkspaceLists,
  setActiveIndicator,
  isIndicatorEnabled,
  setIndicatorEnabled,
  toggleIndicatorEnabled,
  syncActiveEditor,
  forgetEditorTab,
  navigate,
  go(direction: 'back' | 'forward') {
    const location = travel(state.activeEditorPath, direction)
    if (location) navigate(location, true)
  },
  openEditorFile,
  closeEditorTab,
  editorTabLabel,
  bootstrapPythonStatus
}

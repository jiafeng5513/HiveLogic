import { reactive, readonly } from 'vue'
import { ideDockStore } from './ideDock'
import { leftDockStore } from './leftDock'
import {
  requestWorkspaceUiPersist,
  type PersistedWorkbenchSlice
} from '../utils/workspaceUiPersist'
import type { LogLevel, LogSource } from '../../../shared/ipc'

export type EditorReveal = {
  /** Absolute script path when known. */
  file: string | null
  /** 1-based line; null = just focus editor. */
  line: number | null
  /** Bumps so identical file:line still retriggers watchers. */
  token: number
}

export type { LogLevel, LogSource }

export type LogEntry = {
  id: number
  /** Full display line: `[time] [SOURCE] message` */
  text: string
  message: string
  source: LogSource
  level: LogLevel
  time: string
  file?: string | null
  line?: number | null
}

export type AppendLogOptions = {
  file?: string | null
  line?: number | null
  source?: LogSource
  level?: LogLevel
}

const LOG_CAP = 500
const SOURCE_TAG_RE = /^\[(python|main|app|system|watch)\]\s*/i

function inferSource(message: string, explicit?: LogSource): LogSource {
  if (explicit) return explicit
  const m = message.match(SOURCE_TAG_RE)
  if (!m) return 'app'
  const tag = m[1]!.toLowerCase()
  if (tag === 'python') return 'python'
  if (tag === 'main') return 'main'
  if (tag === 'system') return 'system'
  if (tag === 'watch') return 'app'
  return 'app'
}

function stripSourceTag(message: string): string {
  return message.replace(SOURCE_TAG_RE, '')
}

function inferLevel(message: string, explicit?: LogLevel): LogLevel {
  if (explicit) return explicit
  if (/\b(失败|错误|error|exception|traceback|critical)\b/i.test(message)) return 'error'
  if (/\b(警告|warn|warning)\b/i.test(message)) return 'warn'
  return 'info'
}

/** Workbench scene presets (L1 → IdeDock). */
export type WorkbenchMode = 'watch' | 'code' | 'agent'

/** Upper tab in the right IdeDock column. */
export type IdeUpperTab = 'editor' | 'params' | 'agent'

/** @deprecated Prefer IdeUpperTab; kept for localStorage migration. */
export type RightDockTab = 'params' | 'agent'

/** @deprecated Left dock is free-layout; kept for localStorage migration. */
export type LeftUpperTab = 'indicators' | 'strategies'

type LayoutState = {
  logs: LogEntry[]
  editorReveal: EditorReveal | null
  mode: WorkbenchMode
  /** Active view in IdeDock upper pane. */
  ideUpperTab: IdeUpperTab
  leftOpen: boolean
  rightOpen: boolean
  leftSize: number
  rightSize: number
  /** Percent of IdeDock height for the upper (editor/params/agent) pane. */
  ideUpperSize: number
  /** Show workspace file tree beside IdeDock upper content (Grok-style open file). */
  ideFileTreeOpen: boolean
  /** Percent of IdeDock upper width given to the file tree when open. */
  ideFileTreeSize: number
}

let logSeq = 0

type PersistedWorkbench = PersistedWorkbenchSlice &
  Partial<{
    editorPlacement: 'bottom' | 'side'
    bottomSize: number
    editorSideSize: number
    leftTab: LeftUpperTab
    bottomTab: 'editor' | 'logs'
    bottomOpen: boolean
  }>

const MODE_DEFAULTS: Record<
  WorkbenchMode,
  Pick<
    LayoutState,
    'leftOpen' | 'rightOpen' | 'ideUpperTab' | 'leftSize' | 'rightSize' | 'ideUpperSize'
  >
> = {
  watch: {
    leftOpen: true,
    rightOpen: false,
    ideUpperTab: 'editor',
    leftSize: 16,
    rightSize: 36,
    ideUpperSize: 62
  },
  code: {
    leftOpen: true,
    rightOpen: true,
    ideUpperTab: 'editor',
    leftSize: 15,
    rightSize: 38,
    ideUpperSize: 65
  },
  agent: {
    leftOpen: true,
    rightOpen: true,
    ideUpperTab: 'agent',
    leftSize: 14,
    rightSize: 40,
    ideUpperSize: 55
  }
}

function normalizeIdeUpperTab(saved: PersistedWorkbench, fallback: IdeUpperTab): IdeUpperTab {
  if (saved.ideUpperTab === 'editor' || saved.ideUpperTab === 'params' || saved.ideUpperTab === 'agent') {
    return saved.ideUpperTab
  }
  if (saved.rightTab === 'agent' || saved.rightTab === 'params') return saved.rightTab
  return fallback
}

const base = MODE_DEFAULTS.watch

const bootTime = new Date().toLocaleTimeString()
const state = reactive<LayoutState>({
  logs: [
    {
      id: 0,
      time: bootTime,
      source: 'app',
      level: 'info',
      message: 'HiveLogic client started',
      text: `[${bootTime}] [APP] HiveLogic client started`
    }
  ],
  editorReveal: null,
  mode: 'watch',
  ideUpperTab: base.ideUpperTab,
  leftOpen: base.leftOpen,
  rightOpen: base.rightOpen,
  leftSize: base.leftSize,
  rightSize: base.rightSize,
  ideUpperSize: base.ideUpperSize,
  ideFileTreeOpen: false,
  ideFileTreeSize: 28
})

function persistWorkbench(): void {
  requestWorkspaceUiPersist()
}

function exportWorkbench(): PersistedWorkbenchSlice {
  return {
    mode: state.mode,
    ideUpperTab: state.ideUpperTab,
    rightTab: state.ideUpperTab === 'editor' ? 'params' : state.ideUpperTab,
    leftOpen: state.leftOpen,
    rightOpen: state.rightOpen,
    leftSize: state.leftSize,
    rightSize: state.rightSize,
    ideUpperSize: state.ideUpperSize,
    ideFileTreeOpen: state.ideFileTreeOpen,
    ideFileTreeSize: state.ideFileTreeSize
  }
}

function hydrateWorkbench(saved: PersistedWorkbench | null | undefined): void {
  const mode0: WorkbenchMode =
    saved?.mode === 'watch' || saved?.mode === 'code' || saved?.mode === 'agent'
      ? saved.mode
      : 'watch'
  const d = MODE_DEFAULTS[mode0]
  state.mode = mode0
  state.ideUpperTab = normalizeIdeUpperTab(saved ?? {}, d.ideUpperTab)
  state.leftOpen = saved?.leftOpen ?? d.leftOpen
  state.rightOpen = saved?.rightOpen ?? d.rightOpen
  state.leftSize = saved?.leftSize ?? d.leftSize
  state.rightSize = saved?.rightSize ?? d.rightSize
  state.ideUpperSize = saved?.ideUpperSize ?? d.ideUpperSize
  state.ideFileTreeOpen = saved?.ideFileTreeOpen ?? false
  state.ideFileTreeSize = saved?.ideFileTreeSize ?? 28
}

function resetWorkbenchForWorkspace(): void {
  hydrateWorkbench(null)
}

/** @deprecated Left dock uses leftDockStore.openBuiltin. */
function setLeftTab(tab: LeftUpperTab): void {
  ensureLeftOpen()
  leftDockStore.openBuiltin(tab === 'strategies' ? 'strategies' : 'indicators')
}

function ensureLeftOpen(): void {
  if (!state.leftOpen) {
    state.leftOpen = true
    if (leftDockStore.isEmpty()) leftDockStore.resetToDefault()
    persistWorkbench()
  }
}

function closeLeftToEmpty(): void {
  state.leftOpen = false
  persistWorkbench()
}

function ensureRightOpen(): void {
  if (!state.rightOpen) {
    state.rightOpen = true
    if (ideDockStore.isEmpty()) ideDockStore.resetToDefault()
    persistWorkbench()
  }
}

function closeRightToEmpty(): void {
  state.rightOpen = false
  persistWorkbench()
}

function setIdeUpperTab(tab: IdeUpperTab): void {
  if (tab === 'params') {
    openParamsPanel()
    return
  }
  state.ideUpperTab = tab
  state.rightOpen = true
  if (tab === 'agent') ideDockStore.openBuiltin('agent')
  else if (tab === 'editor') {
    /* editor focus is path-driven via workspace / ideDock.openFileTab */
  }
  persistWorkbench()
}

/** @deprecated Use setIdeUpperTab — maps params/agent only. */
function setRightTab(tab: RightDockTab): void {
  setIdeUpperTab(tab)
}

/** @deprecated Bottom dock removed; no-op kept for call-site compat. */
function setBottomTab(_tab: 'editor' | 'logs'): void {
  // IdeDock always hosts editor (upper) + logs (lower).
  if (_tab === 'editor') focusIdeEditor()
  else focusIdeLogs()
}

function appendLog(line: string, opts?: AppendLogOptions): void {
  const stamp = new Date().toLocaleTimeString()
  const source = inferSource(line, opts?.source)
  const message = stripSourceTag(line)
  const level = inferLevel(message, opts?.level)
  const sourceLabel = source.toUpperCase()
  logSeq += 1
  state.logs = [
    ...state.logs.slice(-(LOG_CAP - 1)),
    {
      id: logSeq,
      time: stamp,
      source,
      level,
      message,
      text: `[${stamp}] [${sourceLabel}] ${message}`,
      file: opts?.file ?? null,
      line: opts?.line ?? null
    }
  ]
}

function focusIdeEditor(): void {
  state.rightOpen = true
  state.ideUpperTab = 'editor'
  if (ideDockStore.isEmpty()) ideDockStore.resetToDefault()
  persistWorkbench()
}

function focusIdeLogs(): void {
  if (ideDockStore.opensOnRight('logs')) state.rightOpen = true
  ideDockStore.openBuiltin('logs')
  persistWorkbench()
}

/** Open IdeDock editor + workspace file tree (new File tab picker). */
function openIdeFileTree(): void {
  state.rightOpen = true
  state.ideUpperTab = 'editor'
  state.ideFileTreeOpen = true
  if (ideDockStore.isEmpty()) ideDockStore.resetToDefault()
  const leaves = ideDockStore.collectLeaves()
  const editorLeaf =
    leaves.find((l) => l.tabs.some((t) => t.kind === 'editor')) ?? leaves[0]
  if (editorLeaf) ideDockStore.openFileView(editorLeaf.id, { fileTree: true })
  persistWorkbench()
}

function closeIdeFileTree(): void {
  state.ideFileTreeOpen = false
  persistWorkbench()
}

function toggleIdeFileTree(): void {
  if (state.ideFileTreeOpen) closeIdeFileTree()
  else openIdeFileTree()
}

/** Switch to editor and reveal a 1-based line (Python diagnostics). */
function revealInEditor(file: string | null | undefined, line: number | null | undefined): void {
  focusIdeEditor()
  state.editorReveal = {
    file: file ?? null,
    line: typeof line === 'number' && Number.isFinite(line) && line >= 1 ? Math.floor(line) : null,
    token: Date.now()
  }
}

function clearEditorReveal(): void {
  state.editorReveal = null
}

function applyModeDefaults(mode: WorkbenchMode, soft = false): void {
  const d = MODE_DEFAULTS[mode]
  state.mode = mode
  state.leftOpen = d.leftOpen
  state.rightOpen = d.rightOpen
  state.ideUpperTab = d.ideUpperTab
  if (!soft) {
    state.leftSize = d.leftSize
    state.rightSize = d.rightSize
    state.ideUpperSize = d.ideUpperSize
  }
  if (mode === 'code' && state.leftOpen) {
    if (leftDockStore.isEmpty()) leftDockStore.resetToDefault()
    else leftDockStore.openBuiltin('indicators')
  }
  if (state.rightOpen) {
    if (mode === 'agent') ideDockStore.openBuiltin('agent')
    else if (mode === 'code' && ideDockStore.isEmpty()) ideDockStore.resetToDefault()
  }
  persistWorkbench()
}

function setMode(mode: WorkbenchMode): void {
  applyModeDefaults(mode, false)
}

/** @deprecated Placement is fixed to IdeDock right column. */
function setEditorPlacement(_placement: 'bottom' | 'side'): void {
  focusIdeEditor()
}

function toggleLeft(): void {
  if (state.leftOpen) {
    state.leftOpen = false
  } else {
    state.leftOpen = true
    if (leftDockStore.isEmpty()) leftDockStore.resetToDefault()
  }
  persistWorkbench()
}

function toggleRight(): void {
  if (state.rightOpen) {
    state.rightOpen = false
  } else {
    state.rightOpen = true
    // Re-open with default Agent / Logs layout when dock was emptied.
    if (ideDockStore.isEmpty()) ideDockStore.resetToDefault()
  }
  persistWorkbench()
}

/** @deprecated Bottom dock removed. */
function toggleBottom(): void {
  // no-op
}

/** Open params in the left dock. */
function openParamsPanel(): void {
  ensureLeftOpen()
  leftDockStore.openBuiltin('params')
}

/** Toggle params tab in the left dock. */
function toggleParamsPanel(): void {
  if (state.leftOpen && leftDockStore.hasBuiltin('params')) {
    leftDockStore.closeBuiltin('params')
    if (leftDockStore.isEmpty()) closeLeftToEmpty()
    return
  }
  openParamsPanel()
}

function setPaneSizes(partial: {
  leftSize?: number
  rightSize?: number
  ideUpperSize?: number
  ideFileTreeSize?: number
  /** @deprecated ignored */
  bottomSize?: number
  /** @deprecated ignored */
  editorSideSize?: number
}): void {
  if (partial.leftSize != null) state.leftSize = partial.leftSize
  if (partial.rightSize != null) state.rightSize = partial.rightSize
  if (partial.ideUpperSize != null) state.ideUpperSize = partial.ideUpperSize
  if (partial.ideFileTreeSize != null) state.ideFileTreeSize = partial.ideFileTreeSize
  persistWorkbench()
}

export const layoutStore = {
  state: readonly(state),
  setLeftTab,
  setIdeUpperTab,
  setRightTab,
  setBottomTab,
  appendLog,
  revealInEditor,
  clearEditorReveal,
  focusIdeEditor,
  focusIdeLogs,
  openIdeFileTree,
  closeIdeFileTree,
  toggleIdeFileTree,
  setMode,
  setEditorPlacement,
  toggleLeft,
  toggleRight,
  toggleBottom,
  openParamsPanel,
  toggleParamsPanel,
  setPaneSizes,
  ensureLeftOpen,
  closeLeftToEmpty,
  ensureRightOpen,
  closeRightToEmpty,
  exportWorkbench,
  hydrateWorkbench,
  resetWorkbenchForWorkspace
}

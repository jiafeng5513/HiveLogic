import { reactive, readonly } from 'vue'

export type EditorReveal = {
  /** Absolute script path when known. */
  file: string | null
  /** 1-based line; null = just focus editor. */
  line: number | null
  /** Bumps so identical file:line still retriggers watchers. */
  token: number
}

export type LogEntry = {
  id: number
  text: string
  file?: string | null
  line?: number | null
}

/** Workbench scene presets (L1 → IdeDock). */
export type WorkbenchMode = 'watch' | 'code' | 'agent'

/** Upper tab in the right IdeDock column. */
export type IdeUpperTab = 'editor' | 'params' | 'agent'

/** @deprecated Prefer IdeUpperTab; kept for localStorage migration. */
export type RightDockTab = 'params' | 'agent'

export type LeftUpperTab = 'indicators' | 'strategies' | 'workspace'

type LayoutState = {
  /** Upper left dock tab (watchlist lives in the lower pane permanently). */
  leftTab: LeftUpperTab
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
}

const WORKBENCH_KEY = 'hivelogic.workbenchLayout'
let logSeq = 0

type PersistedWorkbench = Partial<{
  mode: WorkbenchMode
  ideUpperTab: IdeUpperTab
  /** Legacy keys — still read for migration. */
  rightTab: RightDockTab
  editorPlacement: 'bottom' | 'side'
  leftOpen: boolean
  rightOpen: boolean
  leftSize: number
  rightSize: number
  ideUpperSize: number
  /** Legacy sizes ignored for layout but tolerated in JSON. */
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

function loadPersisted(): PersistedWorkbench {
  try {
    const raw = localStorage.getItem(WORKBENCH_KEY)
    if (!raw) return {}
    return JSON.parse(raw) as PersistedWorkbench
  } catch {
    return {}
  }
}

function normalizeIdeUpperTab(saved: PersistedWorkbench, fallback: IdeUpperTab): IdeUpperTab {
  if (saved.ideUpperTab === 'editor' || saved.ideUpperTab === 'params' || saved.ideUpperTab === 'agent') {
    return saved.ideUpperTab
  }
  if (saved.rightTab === 'agent' || saved.rightTab === 'params') return saved.rightTab
  return fallback
}

const saved = loadPersisted()
const mode0: WorkbenchMode =
  saved.mode === 'watch' || saved.mode === 'code' || saved.mode === 'agent' ? saved.mode : 'watch'
const base = MODE_DEFAULTS[mode0]

function normalizeLeftTab(raw: unknown): LeftUpperTab {
  if (raw === 'strategies' || raw === 'workspace' || raw === 'indicators') return raw
  return 'indicators'
}

const state = reactive<LayoutState>({
  leftTab: normalizeLeftTab(saved.leftTab),
  logs: [{ id: 0, text: '[app] HiveLogic client started' }],
  editorReveal: null,
  mode: mode0,
  ideUpperTab: normalizeIdeUpperTab(saved, base.ideUpperTab),
  leftOpen: saved.leftOpen ?? base.leftOpen,
  rightOpen: saved.rightOpen ?? base.rightOpen,
  leftSize: saved.leftSize ?? base.leftSize,
  rightSize: saved.rightSize ?? base.rightSize,
  ideUpperSize: saved.ideUpperSize ?? base.ideUpperSize
})

function persistWorkbench(): void {
  const payload: PersistedWorkbench = {
    mode: state.mode,
    ideUpperTab: state.ideUpperTab,
    rightTab: state.ideUpperTab === 'editor' ? 'params' : state.ideUpperTab,
    leftOpen: state.leftOpen,
    rightOpen: state.rightOpen,
    leftSize: state.leftSize,
    rightSize: state.rightSize,
    ideUpperSize: state.ideUpperSize,
    leftTab: state.leftTab
  }
  localStorage.setItem(WORKBENCH_KEY, JSON.stringify(payload))
}

function setLeftTab(tab: LeftUpperTab): void {
  state.leftTab = tab
  persistWorkbench()
}

function setIdeUpperTab(tab: IdeUpperTab): void {
  state.ideUpperTab = tab
  state.rightOpen = true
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

function appendLog(
  line: string,
  loc?: { file?: string | null; line?: number | null }
): void {
  const stamp = new Date().toLocaleTimeString()
  logSeq += 1
  state.logs = [
    ...state.logs.slice(-199),
    {
      id: logSeq,
      text: `[${stamp}] ${line}`,
      file: loc?.file ?? null,
      line: loc?.line ?? null
    }
  ]
}

function focusIdeEditor(): void {
  state.rightOpen = true
  state.ideUpperTab = 'editor'
  persistWorkbench()
}

function focusIdeLogs(): void {
  state.rightOpen = true
  persistWorkbench()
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
  if (mode === 'code') {
    state.leftTab = 'indicators'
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
  state.leftOpen = !state.leftOpen
  persistWorkbench()
}

function toggleRight(): void {
  state.rightOpen = !state.rightOpen
  persistWorkbench()
}

/** @deprecated Bottom dock removed. */
function toggleBottom(): void {
  // no-op
}

/** Open params in IdeDock upper. */
function openParamsPanel(): void {
  setIdeUpperTab('params')
}

function setPaneSizes(partial: {
  leftSize?: number
  rightSize?: number
  ideUpperSize?: number
  /** @deprecated ignored */
  bottomSize?: number
  /** @deprecated ignored */
  editorSideSize?: number
}): void {
  if (partial.leftSize != null) state.leftSize = partial.leftSize
  if (partial.rightSize != null) state.rightSize = partial.rightSize
  if (partial.ideUpperSize != null) state.ideUpperSize = partial.ideUpperSize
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
  setMode,
  setEditorPlacement,
  toggleLeft,
  toggleRight,
  toggleBottom,
  openParamsPanel,
  setPaneSizes
}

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

type LayoutState = {
  leftTab: 'watchlist' | 'indicators'
  bottomTab: 'editor' | 'logs'
  logs: LogEntry[]
  editorReveal: EditorReveal | null
}

let logSeq = 0

const state = reactive<LayoutState>({
  leftTab: 'watchlist',
  bottomTab: 'editor',
  logs: [{ id: 0, text: '[app] HiveLogic client started' }],
  editorReveal: null
})

function setLeftTab(tab: LayoutState['leftTab']): void {
  state.leftTab = tab
}

function setBottomTab(tab: LayoutState['bottomTab']): void {
  state.bottomTab = tab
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

/** Switch to editor and reveal a 1-based line (Python diagnostics). */
function revealInEditor(file: string | null | undefined, line: number | null | undefined): void {
  state.bottomTab = 'editor'
  state.editorReveal = {
    file: file ?? null,
    line: typeof line === 'number' && Number.isFinite(line) && line >= 1 ? Math.floor(line) : null,
    token: Date.now()
  }
}

function clearEditorReveal(): void {
  state.editorReveal = null
}

export const layoutStore = {
  state: readonly(state),
  setLeftTab,
  setBottomTab,
  appendLog,
  revealInEditor,
  clearEditorReveal
}

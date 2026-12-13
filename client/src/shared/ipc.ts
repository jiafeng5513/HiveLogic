export const IPC = {
  openWorkspace: 'workspace:open',
  createWorkspace: 'workspace:create',
  workspaceExists: 'workspace:exists',
  getDefaultWorkspace: 'workspace:getDefault',
  readTextFile: 'fs:readText',
  writeTextFile: 'fs:writeText',
  listIndicators: 'workspace:listIndicators',
  listStrategies: 'workspace:listStrategies',
  listWorkspaceTree: 'workspace:listTree',
  ensureDemoIndicator: 'workspace:ensureDemo',
  getChrome: 'window:getChrome',
  windowMinimize: 'window:minimize',
  windowMaximize: 'window:maximize',
  windowClose: 'window:close',
  windowIsMaximized: 'window:isMaximized',
  pythonGetStatus: 'python:getStatus',
  pythonStart: 'python:start',
  pythonStop: 'python:stop',
  pythonCalculate: 'python:calculate',
  pythonReadMeta: 'python:readMeta',
  pythonGetStats: 'python:getStats',
  pythonStatusEvent: 'python:status',
  pythonProbeEnv: 'python:probeEnv',
  pythonSelectInterpreter: 'python:selectInterpreter',
  pythonInstallSdk: 'python:installSdk',
  pythonCreateVenv: 'python:createVenv',
  watchIndicators: 'workspace:watchIndicators',
  unwatchIndicators: 'workspace:unwatchIndicators',
  indicatorFileChanged: 'workspace:indicatorFileChanged'
} as const

export type PythonRuntimeStatus = 'stopped' | 'starting' | 'running' | 'error'

export type PythonDoctorReport = {
  ok: boolean
  python: string | null
  executable: string
  sdkVersion: string | null
  minSdkRequired: string
  numpy: boolean
  runtimeDeps: boolean
  arch: string
  isVenv: boolean
  errors: string[]
}

export type PythonEnvInfo = {
  selectedPython: string | null
  packageRoot: string | null
  gateOpen: boolean
  doctor: PythonDoctorReport | null
  candidates: string[]
  minSdkRequired: string
  lastError: string | null
}

export type PythonStatusPayload = {
  status: PythonRuntimeStatus
  port: number
  pid: number | null
  lastError: string | null
  calculateCount: number
  env?: PythonEnvInfo
}

export type PythonOhlcBar = {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export type PythonCalculateRequest = {
  requestId: string
  scriptPath: string
  bars: PythonOhlcBar[]
  inputs?: Record<string, unknown>
  forceReload?: boolean
  /** When set with prevSeries, runtime prefers script `update(...)` if present. */
  fromIndex?: number
  prevSeries?: Record<string, Array<number | null>>
}

export type PythonCalculateResponse = {
  requestId: string
  meta: Record<string, unknown>
  series: Record<string, Array<number | null>>
  diagnostics: { message: string; file?: string | null; line?: number | null } | null
  calculateCount?: number
}

export type PythonReadMetaRequest = {
  scriptPath: string
  inputs?: Record<string, unknown>
  forceReload?: boolean
}

export type PythonReadMetaResponse = {
  meta: Record<string, unknown>
  inputs: Record<string, unknown>
  lookback: number
  diagnostics: { message: string; file?: string | null; line?: number | null } | null
}

export type IndicatorFileChangedPayload = {
  path: string
  event: string
}

export type WindowChrome = {
  platform: 'darwin' | 'win32' | 'linux' | string
  /** Native traffic lights / Win overlay; app draws no custom caption buttons. */
  usesNativeControls: boolean
  /** Left inset for macOS traffic lights. */
  leftInset: number
  /** Right inset for Windows titleBarOverlay controls. */
  rightInset: number
  titleBarHeight: number
}

export type WorkspaceResult = {
  path: string
  name: string
}

export type IndicatorFile = {
  name: string
  path: string
}

/** Same shape as indicators; strategies live under workspace/strategies/. */
export type StrategyFile = {
  name: string
  path: string
}

export type WorkspaceTreeNode = {
  name: string
  path: string
  kind: 'file' | 'dir'
  children?: readonly WorkspaceTreeNode[]
}

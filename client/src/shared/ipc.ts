export const IPC = {
  openWorkspace: 'workspace:open',
  createWorkspace: 'workspace:create',
  workspaceExists: 'workspace:exists',
  getDefaultWorkspace: 'workspace:getDefault',
  readTextFile: 'fs:readText',
  writeTextFile: 'fs:writeText',
  listIndicators: 'workspace:listIndicators',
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
  pythonGetStats: 'python:getStats',
  pythonStatusEvent: 'python:status'
} as const

export type PythonRuntimeStatus = 'stopped' | 'starting' | 'running' | 'error'

export type PythonStatusPayload = {
  status: PythonRuntimeStatus
  port: number
  pid: number | null
  lastError: string | null
  calculateCount: number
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
}

export type PythonCalculateResponse = {
  requestId: string
  meta: Record<string, unknown>
  series: Record<string, Array<number | null>>
  diagnostics: { message: string; file?: string | null; line?: number | null } | null
  calculateCount?: number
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

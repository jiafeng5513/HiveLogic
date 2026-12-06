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
  windowIsMaximized: 'window:isMaximized'
} as const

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

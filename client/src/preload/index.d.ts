import type { ElectronAPI } from '@electron-toolkit/preload'
import type { IndicatorFile, WindowChrome, WorkspaceResult } from '../shared/ipc'

export type HiveLogicApi = {
  openWorkspace: () => Promise<WorkspaceResult | null>
  createWorkspace: () => Promise<WorkspaceResult | null>
  workspaceExists: (workspacePath: string) => Promise<boolean>
  getDefaultWorkspace: () => Promise<WorkspaceResult | null>
  readTextFile: (filePath: string) => Promise<string>
  writeTextFile: (filePath: string, content: string) => Promise<void>
  listIndicators: (workspacePath: string) => Promise<IndicatorFile[]>
  ensureDemoIndicator: (workspacePath: string) => Promise<string>
  getChrome: () => Promise<WindowChrome>
  windowMinimize: () => Promise<void>
  windowMaximize: () => Promise<void>
  windowClose: () => Promise<void>
  windowIsMaximized: () => Promise<boolean>
}

declare global {
  interface Window {
    electron: ElectronAPI
    api: HiveLogicApi
  }
}

export {}

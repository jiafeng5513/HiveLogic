import type { ElectronAPI } from '@electron-toolkit/preload'
import type { IndicatorFile, WorkspaceResult } from '../shared/ipc'

export type HiveLogicApi = {
  openWorkspace: () => Promise<WorkspaceResult | null>
  createWorkspace: () => Promise<WorkspaceResult | null>
  workspaceExists: (workspacePath: string) => Promise<boolean>
  readTextFile: (filePath: string) => Promise<string>
  writeTextFile: (filePath: string, content: string) => Promise<void>
  listIndicators: (workspacePath: string) => Promise<IndicatorFile[]>
  ensureDemoIndicator: (workspacePath: string) => Promise<string>
}

declare global {
  interface Window {
    electron: ElectronAPI
    api: HiveLogicApi
  }
}

export {}

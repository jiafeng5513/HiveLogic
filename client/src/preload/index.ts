import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import { IPC, type IndicatorFile, type WorkspaceResult } from '../shared/ipc'

const api = {
  openWorkspace: (): Promise<WorkspaceResult | null> => ipcRenderer.invoke(IPC.openWorkspace),
  createWorkspace: (): Promise<WorkspaceResult | null> => ipcRenderer.invoke(IPC.createWorkspace),
  workspaceExists: (workspacePath: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.workspaceExists, workspacePath),
  readTextFile: (filePath: string): Promise<string> =>
    ipcRenderer.invoke(IPC.readTextFile, filePath),
  writeTextFile: (filePath: string, content: string): Promise<void> =>
    ipcRenderer.invoke(IPC.writeTextFile, filePath, content),
  listIndicators: (workspacePath: string): Promise<IndicatorFile[]> =>
    ipcRenderer.invoke(IPC.listIndicators, workspacePath),
  ensureDemoIndicator: (workspacePath: string): Promise<string> =>
    ipcRenderer.invoke(IPC.ensureDemoIndicator, workspacePath)
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-expect-error fallback when isolation is off
  window.electron = electronAPI
  // @ts-expect-error fallback when isolation is off
  window.api = api
}

import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import {
  IPC,
  type IndicatorFile,
  type PythonCalculateRequest,
  type PythonCalculateResponse,
  type PythonStatusPayload,
  type WindowChrome,
  type WorkspaceResult
} from '../shared/ipc'

const api = {
  openWorkspace: (): Promise<WorkspaceResult | null> => ipcRenderer.invoke(IPC.openWorkspace),
  createWorkspace: (): Promise<WorkspaceResult | null> => ipcRenderer.invoke(IPC.createWorkspace),
  workspaceExists: (workspacePath: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.workspaceExists, workspacePath),
  getDefaultWorkspace: (): Promise<WorkspaceResult | null> =>
    ipcRenderer.invoke(IPC.getDefaultWorkspace),
  readTextFile: (filePath: string): Promise<string> =>
    ipcRenderer.invoke(IPC.readTextFile, filePath),
  writeTextFile: (filePath: string, content: string): Promise<void> =>
    ipcRenderer.invoke(IPC.writeTextFile, filePath, content),
  listIndicators: (workspacePath: string): Promise<IndicatorFile[]> =>
    ipcRenderer.invoke(IPC.listIndicators, workspacePath),
  ensureDemoIndicator: (workspacePath: string): Promise<string> =>
    ipcRenderer.invoke(IPC.ensureDemoIndicator, workspacePath),
  getChrome: (): Promise<WindowChrome> => ipcRenderer.invoke(IPC.getChrome),
  windowMinimize: (): Promise<void> => ipcRenderer.invoke(IPC.windowMinimize),
  windowMaximize: (): Promise<void> => ipcRenderer.invoke(IPC.windowMaximize),
  windowClose: (): Promise<void> => ipcRenderer.invoke(IPC.windowClose),
  windowIsMaximized: (): Promise<boolean> => ipcRenderer.invoke(IPC.windowIsMaximized),
  pythonGetStatus: (): Promise<PythonStatusPayload> => ipcRenderer.invoke(IPC.pythonGetStatus),
  pythonStart: (): Promise<PythonStatusPayload> => ipcRenderer.invoke(IPC.pythonStart),
  pythonStop: (): Promise<PythonStatusPayload> => ipcRenderer.invoke(IPC.pythonStop),
  pythonGetStats: (): Promise<{ calculateCount: number }> =>
    ipcRenderer.invoke(IPC.pythonGetStats),
  pythonCalculate: (body: PythonCalculateRequest): Promise<PythonCalculateResponse> =>
    ipcRenderer.invoke(IPC.pythonCalculate, body),
  onPythonStatus: (listener: (status: PythonStatusPayload) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: PythonStatusPayload): void => {
      listener(status)
    }
    ipcRenderer.on(IPC.pythonStatusEvent, handler)
    return () => ipcRenderer.removeListener(IPC.pythonStatusEvent, handler)
  }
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

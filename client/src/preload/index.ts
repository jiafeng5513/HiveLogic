import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import {
  IPC,
  type IndicatorFile,
  type PythonCalculateRequest,
  type PythonCalculateResponse,
  type PythonReadMetaRequest,
  type PythonReadMetaResponse,
  type IndicatorFileChangedPayload,
  type PythonEnvInfo,
  type PythonStatusPayload,
  type StrategyFile,
  type WindowChrome,
  type WorkspaceResult,
  type WorkspaceTreeNode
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
  listStrategies: (workspacePath: string): Promise<StrategyFile[]> =>
    ipcRenderer.invoke(IPC.listStrategies, workspacePath),
  listWorkspaceTree: (workspacePath: string): Promise<WorkspaceTreeNode[]> =>
    ipcRenderer.invoke(IPC.listWorkspaceTree, workspacePath),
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
  pythonReadMeta: (body: PythonReadMetaRequest): Promise<PythonReadMetaResponse> =>
    ipcRenderer.invoke(IPC.pythonReadMeta, body),
  pythonProbeEnv: (): Promise<PythonEnvInfo> => ipcRenderer.invoke(IPC.pythonProbeEnv),
  pythonSelectInterpreter: (pythonPath: string): Promise<PythonEnvInfo> =>
    ipcRenderer.invoke(IPC.pythonSelectInterpreter, pythonPath),
  pythonInstallSdk: (): Promise<PythonEnvInfo> => ipcRenderer.invoke(IPC.pythonInstallSdk),
  pythonCreateVenv: (basePython?: string): Promise<PythonEnvInfo> =>
    ipcRenderer.invoke(IPC.pythonCreateVenv, basePython),
  watchIndicators: (workspacePath: string): Promise<void> =>
    ipcRenderer.invoke(IPC.watchIndicators, workspacePath),
  unwatchIndicators: (): Promise<void> => ipcRenderer.invoke(IPC.unwatchIndicators),
  onPythonStatus: (listener: (status: PythonStatusPayload) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: PythonStatusPayload): void => {
      listener(status)
    }
    ipcRenderer.on(IPC.pythonStatusEvent, handler)
    return () => ipcRenderer.removeListener(IPC.pythonStatusEvent, handler)
  },
  onIndicatorFileChanged: (
    listener: (payload: IndicatorFileChangedPayload) => void
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: IndicatorFileChangedPayload
    ): void => {
      listener(payload)
    }
    ipcRenderer.on(IPC.indicatorFileChanged, handler)
    return () => ipcRenderer.removeListener(IPC.indicatorFileChanged, handler)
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

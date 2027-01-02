import type { CourseRequest, CourseResponse } from '../shared/courses'
import type { LanguageOperation, LanguageResult, LanguageStatus } from '../shared/language'
import type { StudyRequest, StudyReport, StrategyDescription, StudyPage, StudyTable, StudyProgress } from '../shared/ipc'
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
  type PythonAddInterpreterRequest,
  type PythonCreateEnvRequest,
  type PythonEnvInfo,
  type PythonLocationProbe,
  type PythonDiscoverExistingRequest,
  type PythonDiscoverExistingResponse,
  type PythonListVersionsRequest,
  type PythonListVersionsResponse,
  type PythonSdkProgressPayload,
  type PythonStatusPayload,
  type AppLogPayload,
  type StrategyFile,
  type WindowChrome,
  type WorkspaceResult,
  type WorkspaceTreeNode
} from '../shared/ipc'

import type { Bridge, Request, PairState } from '../shared/application/bridge'

const bridge: Bridge = {
  lab: (...args) => ipcRenderer.invoke('hl:lab', ...args),
  readSource: (profile, root, path) => ipcRenderer.invoke('hl:source', profile, root, path),
  control: (action, profile) => ipcRenderer.invoke('hl:control', action, profile),
  listen(onState, run) {
    const state = (_: unknown, value: PairState | null) => onState(value)
    const request = async (_: unknown, value: Request) => {
      ipcRenderer.send('hl:reply', { id: value.id, profile: value.profile, result: await run(value) })
    }
    ipcRenderer.on('hl:state', state).on('hl:request', request)
    return () => {
      ipcRenderer.off('hl:state', state).off('hl:request', request)
    }
  }
}

type ModelListener = (state: import('../shared/agent/providers').State) => void
const modelListeners = new Set<ModelListener>()
const models: import('../shared/agent/providers').ModelSettings = async request => {
  const state = await ipcRenderer.invoke('hl:models', request)
  // A failed probe can also revoke previously verified capabilities.
  if (request.op === 'probe') {
    for (const listener of modelListeners) listener(state)
  }
  return state
}
const api = {
  models,
  onModelProbe(listener: ModelListener) {
    modelListeners.add(listener)
    return () => { modelListeners.delete(listener) }
  },
  bridge,
  onExerciseFlush: (flush: () => Promise<boolean>) => {
    const listener = async () => {
      let ok = false
      try { ok = await flush() } finally { ipcRenderer.send(IPC.exercisesFlushed, ok) }
    }
    ipcRenderer.on(IPC.flushExercises, listener)
    return () => ipcRenderer.removeListener(IPC.flushExercises, listener)
  },
  language: (root: string, op: LanguageOperation): Promise<LanguageResult> =>
    ipcRenderer.invoke(IPC.language, root, op),
  onDiagnostics: (callback: (data: import('../shared/language').Diagnostics) => void) => {
    ipcRenderer.on(IPC.diagnostics, (_, data) => callback(data))
  },
  onLanguageStatus: (callback: (status: LanguageStatus) => void) => {
    ipcRenderer.on(IPC.languageStatus, (_, status) => callback(status))
  },
  courses: (root: string, request: CourseRequest): Promise<CourseResponse> =>
    ipcRenderer.invoke(IPC.courses, root, request),
  openWorkspace: (): Promise<WorkspaceResult | null> => ipcRenderer.invoke(IPC.openWorkspace),
  createWorkspace: (): Promise<WorkspaceResult | null> => ipcRenderer.invoke(IPC.createWorkspace),
  workspaceExists: (workspacePath: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.workspaceExists, workspacePath),
  getDefaultWorkspace: (): Promise<WorkspaceResult | null> =>
    ipcRenderer.invoke(IPC.getDefaultWorkspace),
  // Only used during unload, when the renderer cannot wait for an asynchronous reply.
  saveLayoutOnExit: (root: string, json: string): boolean =>
    ipcRenderer.sendSync(IPC.saveLayoutOnExit, root, json),
  existingFiles: (paths: string[]): Promise<string[]> => ipcRenderer.invoke(IPC.existingFiles, paths),
  readTextFile: (filePath: string): Promise<string> =>
    ipcRenderer.invoke(IPC.readTextFile, filePath),
  confirmEditor: (paths: string[], run: boolean) => ipcRenderer.sendSync(IPC.confirmEditor, paths, run),
  saveEditorFile: (path: string, text: string, disk: string) =>
    ipcRenderer.sendSync(IPC.saveEditorFile, path, text, disk),
  writeTextFile: (filePath: string, content: string): Promise<void> =>
    ipcRenderer.invoke(IPC.writeTextFile, filePath, content),
  listIndicators: (workspacePath: string): Promise<IndicatorFile[]> =>
    ipcRenderer.invoke(IPC.listIndicators, workspacePath),
  workspaceFile: (workspace: string, action: import('../shared/ipc').FileAction) => ipcRenderer.invoke(IPC.workspaceFile, workspace, action),
  createScript: (workspace: string, folder: 'indicators' | 'strategies', filename: string, source: string, subdir?: string): Promise<StrategyFile> =>
    ipcRenderer.invoke(IPC.createScript, workspace, folder, filename, source, subdir),
  listStrategies: (workspacePath: string): Promise<StrategyFile[]> =>
    ipcRenderer.invoke(IPC.listStrategies, workspacePath),
  listWorkspaceTree: (workspacePath: string): Promise<WorkspaceTreeNode[]> =>
    ipcRenderer.invoke(IPC.listWorkspaceTree, workspacePath),
  ensureDemoIndicator: (workspacePath: string): Promise<string> =>
    ipcRenderer.invoke(IPC.ensureDemoIndicator, workspacePath),
  getChrome: (): Promise<WindowChrome> => ipcRenderer.invoke(IPC.getChrome),
  notifyUiReady: (): void => {
    ipcRenderer.send(IPC.uiReady)
  },
  windowMinimize: (): Promise<void> => ipcRenderer.invoke(IPC.windowMinimize),
  windowMaximize: (): Promise<void> => ipcRenderer.invoke(IPC.windowMaximize),
  windowClose: (): Promise<void> => ipcRenderer.invoke(IPC.windowClose),
  windowIsMaximized: (): Promise<boolean> => ipcRenderer.invoke(IPC.windowIsMaximized),
  pythonGetStatus: (): Promise<PythonStatusPayload> => ipcRenderer.invoke(IPC.pythonGetStatus),
  pythonStart: (): Promise<PythonStatusPayload> => ipcRenderer.invoke(IPC.pythonStart),
  pythonStop: (): Promise<PythonStatusPayload> => ipcRenderer.invoke(IPC.pythonStop),
  pythonGetStats: (): Promise<{ calculateCount: number }> =>
    ipcRenderer.invoke(IPC.pythonGetStats),
  releaseStudy: (id: string) => ipcRenderer.send(IPC.releaseStudy, id),
  studyPage: (id: string, table: StudyTable, index: number): Promise<StudyPage> =>
    ipcRenderer.invoke(IPC.studyPage, id, table, index),
  onStudyProgress: (listener: (event: StudyProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, event: StudyProgress) => listener(event)
    ipcRenderer.on(IPC.studyProgress, handler)
    return () => ipcRenderer.removeListener(IPC.studyProgress, handler)
  },
  describeStrategy: (workspace: string, strategy: string, id: string): Promise<StrategyDescription> => ipcRenderer.invoke(IPC.describeStrategy, workspace, strategy, id),
  pythonStudy: (body: StudyRequest, id: string): Promise<StudyReport> => ipcRenderer.invoke(IPC.pythonStudy, body, id),
  pythonCalculate: (body: PythonCalculateRequest): Promise<PythonCalculateResponse> =>
    ipcRenderer.invoke(IPC.pythonCalculate, body),
  pythonReadMeta: (body: PythonReadMetaRequest): Promise<PythonReadMetaResponse> =>
    ipcRenderer.invoke(IPC.pythonReadMeta, body),
  pythonProbeEnv: (): Promise<PythonEnvInfo> => ipcRenderer.invoke(IPC.pythonProbeEnv),
  pythonSelectInterpreter: (pythonPath: string): Promise<PythonEnvInfo> =>
    ipcRenderer.invoke(IPC.pythonSelectInterpreter, pythonPath),
  pythonInstallSdk: (): Promise<PythonEnvInfo> => ipcRenderer.invoke(IPC.pythonInstallSdk),
  pythonUninstallSdk: (): Promise<PythonEnvInfo> => ipcRenderer.invoke(IPC.pythonUninstallSdk),
  pythonCreateVenv: (basePython?: string): Promise<PythonEnvInfo> =>
    ipcRenderer.invoke(IPC.pythonCreateVenv, basePython),
  pythonCreateEnv: (body: PythonCreateEnvRequest): Promise<PythonEnvInfo> =>
    ipcRenderer.invoke(IPC.pythonCreateEnv, body),
  pythonAddInterpreter: (body: PythonAddInterpreterRequest): Promise<PythonEnvInfo> =>
    ipcRenderer.invoke(IPC.pythonAddInterpreter, body),
  pythonRemoveInterpreter: (id: string): Promise<PythonEnvInfo> =>
    ipcRenderer.invoke(IPC.pythonRemoveInterpreter, id),
  pythonBrowseExecutable: (): Promise<string | null> =>
    ipcRenderer.invoke(IPC.pythonBrowseExecutable),
  pythonBrowseDirectory: (title?: string): Promise<string | null> =>
    ipcRenderer.invoke(IPC.pythonBrowseDirectory, title),
  pythonProbeLocation: (location: string): Promise<PythonLocationProbe> =>
    ipcRenderer.invoke(IPC.pythonProbeLocation, location),
  pythonListVersions: (body: PythonListVersionsRequest): Promise<PythonListVersionsResponse> =>
    ipcRenderer.invoke(IPC.pythonListVersions, body),
  pythonDiscoverExisting: (
    body: PythonDiscoverExistingRequest
  ): Promise<PythonDiscoverExistingResponse> =>
    ipcRenderer.invoke(IPC.pythonDiscoverExisting, body),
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
  onPythonSdkProgress: (listener: (payload: PythonSdkProgressPayload) => void): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: PythonSdkProgressPayload
    ): void => {
      listener(payload)
    }
    ipcRenderer.on(IPC.pythonSdkProgress, handler)
    return () => ipcRenderer.removeListener(IPC.pythonSdkProgress, handler)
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
  },
  onAppLog: (listener: (payload: AppLogPayload) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: AppLogPayload): void => {
      listener(payload)
    }
    ipcRenderer.on(IPC.appLogEvent, handler)
    return () => ipcRenderer.removeListener(IPC.appLogEvent, handler)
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

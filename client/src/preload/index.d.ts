import type { CourseRequest, CourseResponse } from '../shared/courses'
import type { LanguageOperation, LanguageResult, LanguageStatus } from '../shared/language'
import type { StudyRequest, StudyReport, StrategyDescription, StudyPage, StudyTable, StudyProgress } from '../shared/ipc'
import type { ElectronAPI } from '@electron-toolkit/preload'
import type {
  IndicatorFile,
  PythonCalculateRequest,
  PythonCalculateResponse,
  PythonReadMetaRequest,
  PythonReadMetaResponse,
  IndicatorFileChangedPayload,
  PythonAddInterpreterRequest,
  PythonCreateEnvRequest,
  PythonEnvInfo,
  PythonLocationProbe,
  PythonDiscoverExistingRequest,
  PythonDiscoverExistingResponse,
  PythonListVersionsRequest,
  PythonListVersionsResponse,
  PythonSdkProgressPayload,
  PythonStatusPayload,
  AppLogPayload,
  StrategyFile,
  WindowChrome,
  WorkspaceResult,
  WorkspaceTreeNode
} from '../shared/ipc'

export type HiveLogicApi = {
  onModelProbe: (listener: (state: import('../shared/agent/providers').State) => void) => () => void
  models: import('../shared/agent/providers').ModelSettings
  bridge: import('../shared/application/bridge').Bridge
  onExerciseFlush: (flush: () => Promise<boolean>) => () => void
  language: (root: string, op: LanguageOperation) => Promise<LanguageResult>
  onDiagnostics: (callback: (data: import('../shared/language').Diagnostics) => void) => void
  onLanguageStatus: (callback: (status: LanguageStatus) => void) => void
  courses: (root: string, request: CourseRequest) => Promise<CourseResponse>
  openWorkspace: () => Promise<WorkspaceResult | null>
  createWorkspace: () => Promise<WorkspaceResult | null>
  workspaceExists: (workspacePath: string) => Promise<boolean>
  getDefaultWorkspace: () => Promise<WorkspaceResult | null>
  saveLayoutOnExit: (root: string, json: string) => boolean
  existingFiles: (paths: string[]) => Promise<string[]>
  readTextFile: (filePath: string) => Promise<string>
  confirmEditor: (paths: string[], run: boolean) => 'save' | 'skip' | 'cancel'
  saveEditorFile: (path: string, text: string, disk: string) => string | null | { external: string } | { cancelled: true }
  writeTextFile: (filePath: string, content: string) => Promise<void>
  listIndicators: (workspacePath: string) => Promise<IndicatorFile[]>
  workspaceFile: (workspace: string, action: import('../shared/ipc').FileAction) => Promise<void>
  createScript: (workspace: string, folder: 'indicators' | 'strategies', filename: string, source: string, subdir?: string) => Promise<StrategyFile>
  listStrategies: (workspacePath: string) => Promise<StrategyFile[]>
  listWorkspaceTree: (workspacePath: string) => Promise<WorkspaceTreeNode[]>
  ensureDemoIndicator: (workspacePath: string) => Promise<string>
  getChrome: () => Promise<WindowChrome>
  notifyUiReady: () => void
  windowMinimize: () => Promise<void>
  windowMaximize: () => Promise<void>
  windowClose: () => Promise<void>
  windowIsMaximized: () => Promise<boolean>
  pythonGetStatus: () => Promise<PythonStatusPayload>
  pythonStart: () => Promise<PythonStatusPayload>
  pythonStop: () => Promise<PythonStatusPayload>
  pythonGetStats: () => Promise<{ calculateCount: number }>
  releaseStudy: (id: string) => void
  studyPage: (id: string, table: StudyTable, index: number) => Promise<StudyPage>
  onStudyProgress: (listener: (event: StudyProgress) => void) => () => void
  describeStrategy: (workspace: string, strategy: string, id: string) => Promise<StrategyDescription>
  pythonStudy: (body: StudyRequest, id: string) => Promise<StudyReport>
  pythonCalculate: (body: PythonCalculateRequest) => Promise<PythonCalculateResponse>
  pythonReadMeta: (body: PythonReadMetaRequest) => Promise<PythonReadMetaResponse>
  pythonProbeEnv: () => Promise<PythonEnvInfo>
  pythonSelectInterpreter: (pythonPath: string) => Promise<PythonEnvInfo>
  pythonInstallSdk: () => Promise<PythonEnvInfo>
  pythonUninstallSdk: () => Promise<PythonEnvInfo>
  pythonCreateVenv: (basePython?: string) => Promise<PythonEnvInfo>
  pythonCreateEnv: (body: PythonCreateEnvRequest) => Promise<PythonEnvInfo>
  pythonAddInterpreter: (body: PythonAddInterpreterRequest) => Promise<PythonEnvInfo>
  pythonRemoveInterpreter: (id: string) => Promise<PythonEnvInfo>
  pythonBrowseExecutable: () => Promise<string | null>
  pythonBrowseDirectory: (title?: string) => Promise<string | null>
  pythonProbeLocation: (location: string) => Promise<PythonLocationProbe>
  pythonListVersions: (body: PythonListVersionsRequest) => Promise<PythonListVersionsResponse>
  pythonDiscoverExisting: (
    body: PythonDiscoverExistingRequest
  ) => Promise<PythonDiscoverExistingResponse>
  watchIndicators: (workspacePath: string) => Promise<void>
  unwatchIndicators: () => Promise<void>
  onPythonStatus: (listener: (status: PythonStatusPayload) => void) => () => void
  onPythonSdkProgress: (listener: (payload: PythonSdkProgressPayload) => void) => () => void
  onIndicatorFileChanged: (listener: (payload: IndicatorFileChangedPayload) => void) => () => void
  onAppLog: (listener: (payload: AppLogPayload) => void) => () => void
}

declare global {
  interface Window {
    electron: ElectronAPI
    api: HiveLogicApi
  }
}

export {}

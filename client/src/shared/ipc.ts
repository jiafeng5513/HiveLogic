export const IPC = {
  courses: 'courses:request',
  flushExercises: 'courses:flush',
  exercisesFlushed: 'courses:flushed',
  language: 'language:request',
  diagnostics: 'language:diagnostics',
  languageStatus: 'language:status',
  openWorkspace: 'workspace:open',
  createWorkspace: 'workspace:create',
  workspaceExists: 'workspace:exists',
  getDefaultWorkspace: 'workspace:getDefault',
  saveLayoutOnExit: 'workspace:saveLayoutOnExit',
  existingFiles: 'fs:existingFiles',
  readTextFile: 'fs:readText',
  confirmEditor: 'editor:confirm',
  saveEditorFile: 'editor:save',
  writeTextFile: 'fs:writeText',
  listIndicators: 'workspace:listIndicators',
  workspaceFile: 'workspace:file',
  createScript: 'workspace:createScript',
  listStrategies: 'workspace:listStrategies',
  listWorkspaceTree: 'workspace:listTree',
  ensureDemoIndicator: 'workspace:ensureDemo',
  getChrome: 'window:getChrome',
  uiReady: 'app:uiReady',
  windowMinimize: 'window:minimize',
  windowMaximize: 'window:maximize',
  windowClose: 'window:close',
  windowIsMaximized: 'window:isMaximized',
  pythonGetStatus: 'python:getStatus',
  pythonStart: 'python:start',
  pythonStop: 'python:stop',
  describeStrategy: 'python:describe-strategy',
  pythonStudy: 'python:study',
  studyProgress: 'study:progress',
  releaseStudy: 'study:release',
  studyPage: 'study:page',
  pythonCalculate: 'python:calculate',
  pythonReadMeta: 'python:readMeta',
  pythonGetStats: 'python:getStats',
  pythonStatusEvent: 'python:status',
  pythonProbeEnv: 'python:probeEnv',
  pythonSelectInterpreter: 'python:selectInterpreter',
  pythonInstallSdk: 'python:installSdk',
  pythonUninstallSdk: 'python:uninstallSdk',
  pythonSdkProgress: 'python:sdkProgress',
  pythonCreateVenv: 'python:createVenv',
  pythonCreateEnv: 'python:createEnv',
  pythonAddInterpreter: 'python:addInterpreter',
  pythonRemoveInterpreter: 'python:removeInterpreter',
  pythonBrowseExecutable: 'python:browseExecutable',
  pythonBrowseDirectory: 'python:browseDirectory',
  pythonProbeLocation: 'python:probeLocation',
  pythonListVersions: 'python:listVersions',
  pythonDiscoverExisting: 'python:discoverExisting',
  watchIndicators: 'workspace:watchIndicators',
  unwatchIndicators: 'workspace:unwatchIndicators',
  indicatorFileChanged: 'workspace:indicatorFileChanged',
  /** Main → renderer structured log stream (python stdout, main errors, …). */
  appLogEvent: 'log:append'
} as const

/** Logcat-style channel tag for the unified Logs pane. */
export type LogSource = 'app' | 'python' | 'main' | 'system'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export type AppLogPayload = {
  source: LogSource
  level: LogLevel
  message: string
}

export type PythonRuntimeStatus = 'stopped' | 'starting' | 'running' | 'error'

export type PythonInterpreterKind = 'python' | 'venv' | 'conda' | 'uv'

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

export type PythonInterpreterEntry = {
  id: string
  path: string
  kind: PythonInterpreterKind
  label: string
  version: string | null
  isolated: boolean
  gateOk: boolean
  errors: string[]
}

/** 新建环境：字段随 kind 变化（对齐 PyCharm Add Interpreter） */
export type PythonCreateEnvRequest = {
  kind: 'venv' | 'conda' | 'uv'
  installSdk?: boolean
  /** 目标已有环境时是否覆盖重建（uv / venv） */
  overrideExisting?: boolean
  /** venv：Base Python 可执行文件 */
  basePython?: string
  /** venv / uv：环境目录 Location */
  location?: string
  /** venv：继承 base 的 site-packages */
  inheritSitePackages?: boolean
  /** conda：conda 可执行文件路径 */
  condaPath?: string
  /** conda：环境名（-n） */
  condaName?: string
  /** conda / uv：目标 Python 版本，如 3.12 */
  pythonVersion?: string
  /** uv：uv 可执行文件路径 */
  uvPath?: string
}

export type PythonLocationProbe = {
  path: string
  hasPython: boolean
  python: string | null
}

export type PythonListVersionsRequest = {
  kind: 'conda' | 'uv'
  /** conda / uv 可执行文件；空则用自动发现 */
  toolPath?: string
}

export type PythonListVersionsResponse = {
  versions: string[]
  source: 'uv' | 'conda-cache' | 'conda-pkgs' | 'empty'
  toolPath: string | null
  error: string | null
}

export type PythonExistingCandidate = {
  /** python 可执行文件路径 */
  path: string
  /** 下拉展示文案 */
  label: string
  version: string | null
  kind: PythonInterpreterKind
  /** conda：环境前缀；venv/uv：环境根目录 */
  envRoot?: string | null
}

export type PythonDiscoverExistingRequest = {
  kind: 'python' | 'venv' | 'conda' | 'uv'
  /** conda / uv 可执行文件 */
  toolPath?: string
}

export type PythonDiscoverExistingResponse = {
  candidates: PythonExistingCandidate[]
  toolPath: string | null
  error: string | null
}

export type PythonAddInterpreterRequest = {
  path: string
  kind?: PythonInterpreterKind
  label?: string
}

export type PythonSdkProgressPayload = {
  op: 'install' | 'uninstall'
  /** running | done | error */
  phase: 'start' | 'log' | 'done' | 'error'
  line?: string
}

export type PythonEnvInfo = {
  selectedPython: string | null
  packageRoot: string | null
  gateOpen: boolean
  doctor: PythonDoctorReport | null
  candidates: string[]
  interpreters: PythonInterpreterEntry[]
  discoveredBases: string[]
  discoveredConda: string | null
  discoveredUv: string | null
  defaultLocation: string | null
  defaultCondaName: string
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
  /** Chart symbol / timeframe / exchange timezone for scripts that accept context. */
  context?: { exchange?: string; product?: string; asOfMs?: number; symbol?: string; timeframe?: string; timezone?: string }
}

export type PythonCalculateResponse = {
  requestId: string
  meta: Record<string, unknown>
  series: Record<string, Array<number | null>>
  /** Optional script palette for paletteBy colouring (envelope return). */
  palette?: string[]
  /** Optional drawings snapshot (I5+); ignored until the bridge maps them. */
  drawings?: unknown[]
  diagnostics: { message: string; file?: string | null; line?: number | null } | null
  calculateCount?: number
}

export type PythonReadMetaRequest = {
  scriptPath: string
  inputs?: Record<string, unknown>
  forceReload?: boolean
}

export type PythonReadMetaResponse = {
  revision?: string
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

export type FileAction =
  | { op: 'file' | 'folder' | 'trash' | 'show'; path: string }
  | { op: 'move' | 'copy'; path: string; target: string }

export type WorkspaceTreeNode = {
  name: string
  path: string
  kind: 'file' | 'dir'
  size?: number
  children?: readonly WorkspaceTreeNode[]
}

export type HistoryRange = { start: number; end: number }

export type StrategyValues = Record<string, number | boolean | string>
export type StrategyDescription = {
  revision: string
  warmup: number | string
  fields: Record<string, {
    kind: 'int' | 'float' | 'bool' | 'string' | 'text' | 'choice' | 'color'
    options?: { value: string; label: string }[]
    group?: string
    groupLabel?: string
    label?: string
    default: number | boolean | string
    min?: number
    max?: number
  }>
}

export type StudySizing = {
  source: 'default' | 'strategy'
  kind: 'full' | 'amount' | 'percent' | 'quantity'
  value: string | null
}

export type StudyRequest = {
  timezone?: string
  initialCash: number
  feeRate: number
  slippage: number
  sizing?: { amount?: number; percent?: number }
  strategy: string
  inputs: StrategyValues
  history?: HistoryRange
  workspace: string
  exchange: string
  product: string
  symbol: string
  timeframe: string
  warmup: number
  asOfMs: number
  bars: PythonOhlcBar[]
}

export const STUDY_PAGE_SIZE = 50
export type StudyProgress = { id: string; phase: 'history' | 'running'; done: number; total: number }
export type StudyDecision = {
  intentId: string | null
  time: number
  available: number
  cash: string
  equity: string
  quantity: string
  observations: Record<string, string | null>
  checks: Record<string, boolean | null>
  side: StudyFill['side'] | null
  reason: string | null
  sizing: StudySizing | null
  rejectTime: number | null
  requiredCash: string | null
  status: 'insufficient_cash' | 'idle' | 'filled' | 'already_long' | 'flat' | 'no_next_open'
  fillTime: number | null
  fillPrice: string | null
  execution: { open: string; quantity: string; fee: string; cash: string } | null
}

export type StudyTable = 'trades' | 'fills' | 'decisions'
export type StudyPage = { trades: StudyTrade[]; fills: StudyFill[]; decisions: StudyDecision[] }

export type StudyReport = {
  runtime: {
    strategyPath: string
    python: string
    interpreter: string
    sdk: string
    platform: string
    firstBar: number
  }
  // One character per checkNames entry: 1 true, 0 false, - unevaluated.
  decisionIndex: { time: number; close?: number; states: string }[]
  defaultSize: StudySizing
  tradeCount: number
  fillCount: number
  decisionCount: number
  checkNames: string[]
  observationNames: string[]
  markers: Pick<StudyFill, 'time' | 'price' | 'side' | 'signalTime'>[]
  lines?: { name: string; values: (number | null)[]; colors: (string | null)[] }[]
  strategy: string
  inputs: StrategyValues
  warmup: number
  snapshotId?: string
  performance: StudyPerformance
  revision: string
  equity: string
}

export type StudyFill = {
    openPrice: string
    intentId: string
    sizing: StudySizing | null
    time: number
    signalTime: number
    side: 'buy' | 'sell'
    reason: string
    quantity: string
    price: string
    fee: string
    cash: string
}

export type StudyPerformance = {
  initial: string
  feeRate: string
  slippage: string
  fees: string
  slipCost: string
  net: string
  returnRate: string
  benchmark: string | null
  realized: string
  unrealized: string
  openTime: number | null
  maxDrawdown: string
  drawdownAmount: string
  peakTime: number | null
  troughTime: number | null
  wins: number
  losses: number
  flat: number
  winRate: string | null
  avgWin: string | null
  avgLoss: string | null
  payoff: string | null
  profitFactor: string | null
  avgBars: string | null
  curve: Array<{ time: number; equity: string; drawdown: string }>
}

export type StudyTrade = {
    entryIntentId: string
    exitIntentId: string
    entrySignalTime: number
    exitSignalTime: number
    entryReason: string
    exitReason: string
    entryTime: number
    exitTime: number
    entry: string
    exit: string
    bars: number
    fees: string
    pnl: string
    returnRate: string
}

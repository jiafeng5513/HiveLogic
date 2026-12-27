import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import { existsSync } from 'fs'
import { is } from '@electron-toolkit/utils'
import {
  IPC,
  type PythonEnvInfo,
  type PythonReadMetaRequest,
  type PythonReadMetaResponse,
  type PythonRuntimeStatus,
  type PythonSdkProgressPayload
} from '../shared/ipc'
import { broadcastAppLog, broadcastToRenderers, feedLineBuffer } from './logBridge'
import {
  addExistingInterpreter,
  buildInterpreterEntries,
  cachedDoctor,
  createManagedEnv,
  defaultCondaEnvName,
  defaultNewEnvLocation,
  discoverCondaExecutable,
  discoverUvExecutable,
  installSdkEditable,
  isVirtualEnv,
  uninstallSdkPackage,
  listCandidateInterpreters,
  listDiscoveredBases,
  loadStoredPythonPath,
  MIN_SDK_VERSION,
  pickDirectory,
  discoverExistingCandidates,
  listManagedPythonVersions,
  pickPythonExecutable,
  probeEnvLocation,
  removeInterpreter,
  resolveSdkPackageRoot,
  resolveSelectedPython,
  runDoctorAsync,
  saveStoredPythonPath,
  type CreateEnvOptions,
  type DoctorReport,
  type InterpreterKind,
  type PythonEnvSnapshot
} from './pythonEnv'
import { pythonProcessEnv } from './pythonProcessEnv'

const DEFAULT_PORT = 18765
const HOST = '127.0.0.1'
const MAX_RESTARTS = 5
const RESTART_WINDOW_MS = 60_000
const HEALTH_TIMEOUT_MS = 800

export type PythonCalculateRequest = {
  requestId: string
  scriptPath: string
  bars: Array<Record<string, unknown>>
  inputs?: Record<string, unknown>
  forceReload?: boolean
  fromIndex?: number
  prevSeries?: Record<string, Array<number | null>>
  context?: { exchange?: string; product?: string; asOfMs?: number; symbol?: string; timeframe?: string; timezone?: string }
}

export type PythonCalculateResponse = {
  requestId: string
  meta: Record<string, unknown>
  series: Record<string, Array<number | null>>
  palette?: string[]
  drawings?: unknown[]
  diagnostics: { message: string; file?: string | null; line?: number | null } | null
  calculateCount?: number
}

type RuntimeState = {
  status: PythonRuntimeStatus
  port: number
  pid: number | null
  lastError: string | null
  calculateCount: number
  /** Env gate / doctor summary for UI */
  env: PythonEnvInfo
}

let child: ChildProcess | null = null
let intentionalStop = false
let restartTimestamps: number[] = []
let starting: Promise<RuntimeState> | null = null
let lastDoctor: DoctorReport | null = null

const state: RuntimeState = {
  status: 'stopped',
  port: Number(process.env.HIVELOGIC_PYTHON_PORT || DEFAULT_PORT) || DEFAULT_PORT,
  pid: null,
  lastError: null,
  calculateCount: 0,
  env: emptyEnvInfo()
}

function emptyEnvInfo(): PythonEnvInfo {
  return {
    selectedPython: null,
    packageRoot: null,
    gateOpen: false,
    doctor: null,
    candidates: [],
    interpreters: [],
    discoveredBases: [],
    discoveredConda: null,
    discoveredUv: null,
    defaultLocation: null,
    defaultCondaName: defaultCondaEnvName(),
    minSdkRequired: MIN_SDK_VERSION,
    lastError: null
  }
}

function broadcast(): void {
  broadcastToRenderers(IPC.pythonStatusEvent, getStatus())
}

function broadcastSdkProgress(payload: PythonSdkProgressPayload): void {
  broadcastToRenderers(IPC.pythonSdkProgress, payload)
}

function setState(patch: Partial<RuntimeState>): void {
  Object.assign(state, patch)
  broadcast()
}

async function refreshEnvInfo(extra?: Partial<PythonEnvInfo>): Promise<PythonEnvInfo> {
  const packageRoot = resolveSdkPackageRoot()
  const selectedPython = resolveSelectedPython(packageRoot)
  const candidates = listCandidateInterpreters(packageRoot)
  const interpreters = await buildInterpreterEntries(packageRoot, selectedPython)
  const discoveredBases = listDiscoveredBases(packageRoot).filter(
    (p) => !p.includes('/.venv/') && !p.includes('\\.venv\\')
  )
  let doctor = lastDoctor
  let gateOpen = false
  let lastError: string | null = null

  if (!selectedPython) {
    lastError = '未配置 Python 环境：请到设置 → Python 环境（无 sdk/.venv 时请添加或新建）'
    doctor = null
  } else {
    doctor = cachedDoctor(selectedPython) ?? (await runDoctorAsync(selectedPython, MIN_SDK_VERSION))
    lastDoctor = doctor
    gateOpen = doctor.ok
    if (!doctor.ok) {
      lastError = `环境不合格: ${(doctor.errors || []).join(', ') || 'doctor failed'}`
    }
  }

  const env: PythonEnvInfo = {
    selectedPython,
    packageRoot,
    gateOpen,
    doctor,
    candidates,
    interpreters,
    discoveredBases,
    discoveredConda: discoverCondaExecutable(),
    discoveredUv: discoverUvExecutable(),
    defaultLocation: defaultNewEnvLocation(packageRoot),
    defaultCondaName: defaultCondaEnvName(),
    minSdkRequired: MIN_SDK_VERSION,
    lastError,
    ...extra
  }
  state.env = env
  return env
}

export async function getEnvSnapshot(): Promise<PythonEnvSnapshot> {
  const env = await refreshEnvInfo()
  return {
    selectedPython: env.selectedPython,
    packageRoot: env.packageRoot,
    doctor: env.doctor,
    lastError: env.lastError,
    gateOpen: env.gateOpen,
    interpreters: env.interpreters
  }
}

export function getStatus(): RuntimeState {
  return {
    ...state,
    env: { ...state.env }
  }
}

async function waitForHealth(port: number, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastError = 'timeout'
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://${HOST}:${port}/health`, {
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS)
      })
      if (res.ok) {
        const body = (await res.json()) as { calculateCount?: number }
        if (typeof body.calculateCount === 'number') {
          state.calculateCount = body.calculateCount
        }
        return
      }
      lastError = `HTTP ${res.status}`
    } catch (error) {
      lastError = String(error)
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`Python runtime health check failed: ${lastError}`)
}

function noteRestart(): boolean {
  const now = Date.now()
  restartTimestamps = restartTimestamps.filter((t) => now - t < RESTART_WINDOW_MS)
  restartTimestamps.push(now)
  return restartTimestamps.length <= MAX_RESTARTS
}

function attachChild(proc: ChildProcess, port: number): void {
  child = proc
  setState({ status: 'starting', port, pid: proc.pid ?? null, lastError: null })

  let stdoutBuf = ''
  let stderrBuf = ''
  proc.stdout?.on('data', (chunk) => {
    stdoutBuf = feedLineBuffer(stdoutBuf, String(chunk), (line) => {
      broadcastAppLog('python', line, 'info')
    })
  })
  proc.stderr?.on('data', (chunk) => {
    stderrBuf = feedLineBuffer(stderrBuf, String(chunk), (line) => {
      // uvicorn access / info often on stderr — keep as warn only for obvious errors
      const level =
        /\b(error|exception|traceback|critical)\b/i.test(line) || line.startsWith('ERROR')
          ? 'error'
          : 'warn'
      broadcastAppLog('python', line, level)
    })
  })
  proc.on('exit', (code, signal) => {
    child = null
    if (stdoutBuf.trim()) broadcastAppLog('python', stdoutBuf.trim(), 'info')
    if (stderrBuf.trim()) broadcastAppLog('python', stderrBuf.trim(), 'warn')
    stdoutBuf = ''
    stderrBuf = ''
    const msg = `exited code=${code} signal=${signal}`
    broadcastAppLog('python', msg, intentionalStop ? 'info' : 'error')
    if (intentionalStop) {
      setState({ status: 'stopped', pid: null, lastError: null })
      return
    }
    setState({ status: 'error', pid: null, lastError: msg })
    if (!noteRestart()) {
      setState({
        status: 'error',
        lastError: `restart limit exceeded (${MAX_RESTARTS}/${RESTART_WINDOW_MS}ms)`
      })
      broadcastAppLog(
        'python',
        `restart limit exceeded (${MAX_RESTARTS}/${RESTART_WINDOW_MS}ms)`,
        'error'
      )
      return
    }
    void startPythonRuntime().catch((error) => {
      broadcastAppLog('python', `restart failed: ${String(error)}`, 'error')
    })
  })
}

export async function selectPythonInterpreter(pythonPath: string): Promise<PythonEnvInfo> {
  if (!pythonPath || !existsSync(pythonPath)) {
    throw new Error(`解释器不存在: ${pythonPath}`)
  }
  saveStoredPythonPath(pythonPath)
  addExistingInterpreter({ path: pythonPath, select: true })
  const env = await refreshEnvInfo()
  broadcast()
  return env
}

export async function probePythonEnv(): Promise<PythonEnvInfo> {
  const env = await refreshEnvInfo()
  broadcast()
  return env
}

export async function installHiveLogicSdk(): Promise<PythonEnvInfo> {
  const packageRoot = resolveSdkPackageRoot()
  if (!packageRoot) {
    throw new Error('找不到 SDK 包根（期望 sdk/pyproject.toml）')
  }
  const pythonBin = resolveSelectedPython(packageRoot)
  if (!pythonBin) {
    throw new Error('未选择解释器')
  }
  if (!isVirtualEnv(pythonBin)) {
    throw new Error('拒绝安装：当前解释器不是隔离环境。请新建 venv/conda/uv 环境。')
  }
  broadcastSdkProgress({ op: 'install', phase: 'start', line: '开始安装 hivelogic…' })
  try {
    await installSdkEditable(pythonBin, packageRoot, (line) => {
      broadcastSdkProgress({ op: 'install', phase: 'log', line })
    })
    broadcastSdkProgress({ op: 'install', phase: 'done', line: '安装完成' })
  } catch (error) {
    broadcastSdkProgress({
      op: 'install',
      phase: 'error',
      line: String((error as Error).message || error)
    })
    throw error
  }
  const env = await refreshEnvInfo()
  broadcast()
  return env
}

export async function uninstallHiveLogicSdk(): Promise<PythonEnvInfo> {
  const packageRoot = resolveSdkPackageRoot()
  const pythonBin = resolveSelectedPython(packageRoot)
  if (!pythonBin) {
    throw new Error('未选择解释器')
  }
  if (!isVirtualEnv(pythonBin)) {
    throw new Error('拒绝卸载：当前解释器不是隔离环境。')
  }
  broadcastSdkProgress({ op: 'uninstall', phase: 'start', line: '开始卸载 hivelogic…' })
  try {
    await uninstallSdkPackage(pythonBin, (line) => {
      broadcastSdkProgress({ op: 'uninstall', phase: 'log', line })
    })
    broadcastSdkProgress({ op: 'uninstall', phase: 'done', line: '卸载完成' })
  } catch (error) {
    broadcastSdkProgress({
      op: 'uninstall',
      phase: 'error',
      line: String((error as Error).message || error)
    })
    throw error
  }
  try {
    await stopPythonRuntime()
  } catch {
    // ignore — 卸载后进程本就不应继续
  }
  const env = await refreshEnvInfo()
  broadcast()
  return env
}

export async function createSdkVenv(basePython?: string): Promise<PythonEnvInfo> {
  const packageRoot = resolveSdkPackageRoot()
  if (!packageRoot) {
    throw new Error('找不到 SDK 包根（期望 sdk/pyproject.toml）')
  }
  const base =
    basePython?.trim() ||
    listDiscoveredBases(packageRoot).find((p) => !p.includes('.venv')) ||
    (process.platform === 'win32' ? 'python' : 'python3')

  await createManagedEnv({
    kind: 'venv',
    basePython: base,
    location: defaultNewEnvLocation(packageRoot),
    installSdk: true
  })
  const env = await refreshEnvInfo()
  broadcast()
  return env
}

export async function createPythonEnv(options: CreateEnvOptions): Promise<PythonEnvInfo> {
  await createManagedEnv({ ...options, installSdk: options.installSdk !== false })
  const env = await refreshEnvInfo()
  broadcast()
  return env
}

export async function addPythonInterpreter(payload: {
  path: string
  kind?: InterpreterKind
  label?: string
}): Promise<PythonEnvInfo> {
  addExistingInterpreter({ ...payload, select: true })
  const env = await refreshEnvInfo()
  broadcast()
  return env
}

export async function removePythonInterpreter(id: string): Promise<PythonEnvInfo> {
  removeInterpreter(id)
  const env = await refreshEnvInfo()
  broadcast()
  return env
}

export async function browsePythonExecutable(): Promise<string | null> {
  return pickPythonExecutable()
}

export function probePythonLocation(location: string): {
  path: string
  hasPython: boolean
  python: string | null
} {
  return probeEnvLocation(location)
}

export function listPythonVersions(opts: {
  kind: 'conda' | 'uv'
  toolPath?: string
}): {
  versions: string[]
  source: 'uv' | 'conda-cache' | 'conda-pkgs' | 'empty'
  toolPath: string | null
  error: string | null
} {
  return listManagedPythonVersions(opts)
}

export function discoverExistingPython(opts: {
  kind: 'python' | 'venv' | 'conda' | 'uv'
  toolPath?: string
}): {
  candidates: ReturnType<typeof discoverExistingCandidates>['candidates']
  toolPath: string | null
  error: string | null
} {
  return discoverExistingCandidates({
    ...opts,
    packageRoot: resolveSdkPackageRoot()
  })
}

export async function browseDirectory(title?: string): Promise<string | null> {
  return pickDirectory(title)
}

export async function startPythonRuntime(): Promise<RuntimeState> {
  if (state.status === 'running' && child && !child.killed) {
    return getStatus()
  }
  if (starting) return starting

  starting = (async () => {
    intentionalStop = false
    const env = await refreshEnvInfo()
    if (!env.selectedPython) {
      setState({
        status: 'error',
        lastError: env.lastError || '未配置 Python 环境',
        env
      })
      return getStatus()
    }
    if (!env.gateOpen) {
      setState({
        status: 'error',
        lastError: env.lastError || 'Python 环境不合格（doctor）',
        env
      })
      return getStatus()
    }

    const packageRoot = env.packageRoot
    const pythonBin = env.selectedPython
    if (!packageRoot) {
      setState({
        status: 'error',
        lastError: 'sdk package root not found (expected sdk/pyproject.toml)'
      })
      return getStatus()
    }

    const port = state.port

    if (child && !child.killed) {
      intentionalStop = true
      child.kill('SIGTERM')
      child = null
      intentionalStop = false
    }

    setState({ status: 'starting', port, pid: null, lastError: null })

    const procEnv = pythonProcessEnv({
      HIVELOGIC_PYTHON_PORT: String(port)
    })

    const proc = spawn(
      pythonBin,
      ['-m', 'hivelogic.server', '--host', HOST, '--port', String(port)],
      {
        cwd: packageRoot,
        env: procEnv,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      }
    )
    attachChild(proc, port)

    try {
      await waitForHealth(port)
      setState({ status: 'running', port, pid: proc.pid ?? null, lastError: null })
    } catch (error) {
      intentionalStop = true
      proc.kill('SIGTERM')
      child = null
      setState({
        status: 'error',
        pid: null,
        lastError: String(error)
      })
    }

    return getStatus()
  })()

  try {
    return await starting
  } finally {
    starting = null
  }
}

export async function stopPythonRuntime(): Promise<RuntimeState> {
  intentionalStop = true
  if (child && !child.killed) {
    child.kill('SIGTERM')
    child = null
  }
  setState({ status: 'stopped', pid: null, lastError: null })
  return getStatus()
}

export async function pythonCalculate(
  body: PythonCalculateRequest
): Promise<PythonCalculateResponse> {
  if (state.status !== 'running') {
    await startPythonRuntime()
  }
  if (state.status !== 'running') {
    throw new Error(state.lastError || 'Python runtime is not running')
  }

  const res = await fetch(`http://${HOST}:${state.port}/v1/calculate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requestId: body.requestId,
      scriptPath: body.scriptPath,
      bars: body.bars,
      inputs: body.inputs ?? {},
      forceReload: body.forceReload ?? true,
      fromIndex: body.fromIndex,
      prevSeries: body.prevSeries,
      context: body.context
    }),
    signal: AbortSignal.timeout(60_000)
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`calculate failed: HTTP ${res.status} ${text}`)
  }

  const payload = (await res.json()) as PythonCalculateResponse
  if (typeof payload.calculateCount === 'number') {
    state.calculateCount = payload.calculateCount
  }
  return payload
}

export async function pythonReadMeta(
  body: PythonReadMetaRequest
): Promise<PythonReadMetaResponse> {
  if (state.status !== 'running') {
    await startPythonRuntime()
  }
  if (state.status !== 'running') {
    throw new Error(state.lastError || 'Python runtime is not running')
  }

  const res = await fetch(`http://${HOST}:${state.port}/v1/meta`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      scriptPath: body.scriptPath,
      inputs: body.inputs ?? {},
      forceReload: body.forceReload ?? true
    }),
    signal: AbortSignal.timeout(30_000)
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`readMeta failed: HTTP ${res.status} ${text}`)
  }

  return (await res.json()) as PythonReadMetaResponse
}

export async function pythonGetStats(): Promise<{ calculateCount: number }> {
  if (state.status !== 'running') {
    return { calculateCount: state.calculateCount }
  }
  const res = await fetch(`http://${HOST}:${state.port}/stats`, {
    signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS)
  })
  if (!res.ok) return { calculateCount: state.calculateCount }
  const body = (await res.json()) as { calculateCount?: number }
  if (typeof body.calculateCount === 'number') {
    state.calculateCount = body.calculateCount
  }
  return { calculateCount: state.calculateCount }
}

/** Dev helper */
export function describePythonPaths(): {
  packageRoot: string | null
  pythonBin: string | null
  isDev: boolean
  packaged: boolean
  stored: string | null
} {
  const packageRoot = resolveSdkPackageRoot()
  return {
    packageRoot,
    pythonBin: resolveSelectedPython(packageRoot),
    isDev: is.dev,
    packaged: app.isPackaged,
    stored: loadStoredPythonPath()
  }
}

// Eager refresh on module load is deferred to app ready via startPythonRuntime / probe.
export { resolveSdkPackageRoot as resolvePythonPackageRoot }

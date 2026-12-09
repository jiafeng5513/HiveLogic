import { app, BrowserWindow } from 'electron'
import { spawn, type ChildProcess, execFileSync } from 'child_process'
import { existsSync, statSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { is } from '@electron-toolkit/utils'
import {
  IPC,
  type PythonReadMetaRequest,
  type PythonReadMetaResponse,
  type PythonRuntimeStatus
} from '../shared/ipc'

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
}

export type PythonCalculateResponse = {
  requestId: string
  meta: Record<string, unknown>
  series: Record<string, Array<number | null>>
  diagnostics: { message: string; file?: string | null; line?: number | null } | null
  calculateCount?: number
}

type RuntimeState = {
  status: PythonRuntimeStatus
  port: number
  pid: number | null
  lastError: string | null
  calculateCount: number
}

let child: ChildProcess | null = null
let intentionalStop = false
let restartTimestamps: number[] = []
let starting: Promise<RuntimeState> | null = null
const state: RuntimeState = {
  status: 'stopped',
  port: Number(process.env.HIVELOGIC_PYTHON_PORT || DEFAULT_PORT) || DEFAULT_PORT,
  pid: null,
  lastError: null,
  calculateCount: 0
}

function broadcast(): void {
  const payload = getStatus()
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC.pythonStatusEvent, payload)
    }
  }
}

function setState(patch: Partial<RuntimeState>): void {
  Object.assign(state, patch)
  broadcast()
}

function findRepoPythonRoot(start: string): string | null {
  let current = resolve(start)
  for (let i = 0; i < 8; i++) {
    const candidate = join(current, 'python')
    if (existsSync(join(candidate, 'pyproject.toml'))) return candidate
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return null
}

export function resolvePythonPackageRoot(): string | null {
  const fromEnv = process.env.HIVELOGIC_PYTHON_ROOT?.trim()
  if (fromEnv) {
    const abs = resolve(fromEnv)
    if (existsSync(join(abs, 'pyproject.toml'))) return abs
  }

  const fromMain = findRepoPythonRoot(__dirname)
  if (fromMain) return fromMain

  const fromCwd = findRepoPythonRoot(process.cwd())
  if (fromCwd) return fromCwd

  try {
    return findRepoPythonRoot(app.getAppPath())
  } catch {
    return null
  }
}

function venvPython(packageRoot: string): string | null {
  const unix = join(packageRoot, '.venv', 'bin', 'python')
  const win = join(packageRoot, '.venv', 'Scripts', 'python.exe')
  if (existsSync(unix)) return unix
  if (existsSync(win)) return win
  return null
}

export function resolvePythonExecutable(packageRoot: string | null): string {
  const fromEnv = process.env.HIVELOGIC_PYTHON?.trim()
  if (fromEnv && existsSync(fromEnv)) return fromEnv

  if (packageRoot) {
    const venv = venvPython(packageRoot)
    if (venv) return venv
  }

  return process.platform === 'win32' ? 'python' : 'python3'
}

function ensureEditableInstall(pythonBin: string, packageRoot: string): void {
  try {
    execFileSync(pythonBin, ['-c', 'import hivelogic, hivelogic.server'], {
      cwd: packageRoot,
      stdio: 'ignore',
      timeout: 8_000,
      env: process.env
    })
    return
  } catch {
    // fall through to install
  }

  console.log('[python] installing editable package into interpreter', pythonBin)
  execFileSync(pythonBin, ['-m', 'pip', 'install', '-e', packageRoot], {
    cwd: packageRoot,
    stdio: 'inherit',
    timeout: 180_000,
    env: process.env
  })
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

  proc.stdout?.on('data', (chunk) => {
    console.log(`[python:stdout] ${String(chunk).trimEnd()}`)
  })
  proc.stderr?.on('data', (chunk) => {
    console.error(`[python:stderr] ${String(chunk).trimEnd()}`)
  })
  proc.on('exit', (code, signal) => {
    child = null
    const msg = `exited code=${code} signal=${signal}`
    console.warn('[python]', msg)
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
      return
    }
    void startPythonRuntime().catch((error) => {
      console.error('[python] restart failed', error)
    })
  })
}

export function getStatus(): RuntimeState {
  return { ...state }
}

export async function startPythonRuntime(): Promise<RuntimeState> {
  if (state.status === 'running' && child && !child.killed) {
    return getStatus()
  }
  if (starting) return starting

  starting = (async () => {
    intentionalStop = false
    const packageRoot = resolvePythonPackageRoot()
    if (!packageRoot) {
      setState({
        status: 'error',
        lastError: 'python package root not found (expected python/pyproject.toml)'
      })
      return getStatus()
    }

    const pythonBin = resolvePythonExecutable(packageRoot)
    const port = state.port

    try {
      ensureEditableInstall(pythonBin, packageRoot)
    } catch (error) {
      setState({
        status: 'error',
        lastError: `pip install -e failed: ${String(error)}`
      })
      return getStatus()
    }

    if (child && !child.killed) {
      intentionalStop = true
      child.kill('SIGTERM')
      child = null
      intentionalStop = false
    }

    setState({ status: 'starting', port, pid: null, lastError: null })

    const env = {
      ...process.env,
      HIVELOGIC_PYTHON_PORT: String(port),
      PYTHONUNBUFFERED: '1'
    }

    const proc = spawn(
      pythonBin,
      ['-m', 'hivelogic.server', '--host', HOST, '--port', String(port)],
      {
        cwd: packageRoot,
        env,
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
      prevSeries: body.prevSeries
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

/** Dev helper: confirm package root discovery without spawning. */
export function describePythonPaths(): {
  packageRoot: string | null
  pythonBin: string
  isDev: boolean
  packaged: boolean
} {
  const packageRoot = resolvePythonPackageRoot()
  return {
    packageRoot,
    pythonBin: resolvePythonExecutable(packageRoot),
    isDev: is.dev,
    packaged: app.isPackaged
  }
}

export function assertPackageRootLooksValid(packageRoot: string): boolean {
  try {
    return statSync(packageRoot).isDirectory() && existsSync(join(packageRoot, 'pyproject.toml'))
  } catch {
    return false
  }
}

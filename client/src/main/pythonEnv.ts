/**
 * Python interpreter discovery, doctor, venv create, SDK install.
 * Does not redistribute CPython — user-supplied interpreters only.
 */
import { app } from 'electron'
import { execFileSync, spawnSync } from 'child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'fs'
import { dirname, join, resolve } from 'path'

export const MIN_SDK_VERSION = '0.2.0'

export type DoctorReport = {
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

export type PythonEnvSnapshot = {
  selectedPython: string | null
  packageRoot: string | null
  doctor: DoctorReport | null
  lastError: string | null
  gateOpen: boolean
}

type StoredEnv = {
  selectedPython?: string | null
}

function envStorePath(): string {
  return join(app.getPath('userData'), 'python-env.json')
}

export function loadStoredPythonPath(): string | null {
  try {
    const raw = readFileSync(envStorePath(), 'utf8')
    const data = JSON.parse(raw) as StoredEnv
    const p = data.selectedPython?.trim()
    if (p && existsSync(p)) return p
  } catch {
    // ignore
  }
  return null
}

export function saveStoredPythonPath(pythonPath: string | null): void {
  const payload: StoredEnv = { selectedPython: pythonPath }
  mkdirSync(dirname(envStorePath()), { recursive: true })
  writeFileSync(envStorePath(), JSON.stringify(payload, null, 2), 'utf8')
}

function findRepoSdkRoot(start: string): string | null {
  let current = resolve(start)
  for (let i = 0; i < 8; i++) {
    const candidate = join(current, 'sdk')
    if (existsSync(join(candidate, 'pyproject.toml'))) return candidate
    // Legacy alias during transition
    const legacy = join(current, 'python')
    if (existsSync(join(legacy, 'pyproject.toml'))) return legacy
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return null
}

export function resolveSdkPackageRoot(): string | null {
  const fromEnv =
    process.env.HIVELOGIC_SDK_ROOT?.trim() || process.env.HIVELOGIC_PYTHON_ROOT?.trim()
  if (fromEnv) {
    const abs = resolve(fromEnv)
    if (existsSync(join(abs, 'pyproject.toml'))) return abs
  }

  const fromMain = findRepoSdkRoot(__dirname)
  if (fromMain) return fromMain

  const fromCwd = findRepoSdkRoot(process.cwd())
  if (fromCwd) return fromCwd

  try {
    return findRepoSdkRoot(app.getAppPath())
  } catch {
    return null
  }
}

export function venvPythonAt(packageRoot: string): string | null {
  const unix = join(packageRoot, '.venv', 'bin', 'python')
  const win = join(packageRoot, '.venv', 'Scripts', 'python.exe')
  if (existsSync(unix)) return unix
  if (existsSync(win)) return win
  return null
}

/** Prefer stored path, else sdk/.venv. Never silently fall back to system python. */
export function resolveSelectedPython(packageRoot: string | null): string | null {
  const fromEnv = process.env.HIVELOGIC_PYTHON?.trim()
  if (fromEnv && existsSync(fromEnv)) return fromEnv

  const stored = loadStoredPythonPath()
  if (stored) return stored

  if (packageRoot) {
    const venv = venvPythonAt(packageRoot)
    if (venv) {
      saveStoredPythonPath(venv)
      return venv
    }
  }

  return null
}

export function isVirtualEnv(pythonBin: string): boolean {
  try {
    const code = `
import sys, json, os
from pathlib import Path
venv = getattr(sys, "base_prefix", sys.prefix) != sys.prefix or hasattr(sys, "real_prefix")
cfg = Path(sys.prefix) / "pyvenv.cfg"
print(json.dumps({"venv": bool(venv or cfg.is_file())}))
`
    const out = execFileSync(pythonBin, ['-c', code], {
      encoding: 'utf8',
      timeout: 8_000,
      env: process.env
    }).trim()
    const parsed = JSON.parse(out) as { venv?: boolean }
    return !!parsed.venv
  } catch {
    // Heuristic: path contains .venv or env
    const lower = pythonBin.toLowerCase()
    return lower.includes(`${join('', '.venv')}`) || lower.includes('/.venv/') || lower.includes('\\envs\\')
  }
}

export function runDoctor(pythonBin: string, minSdk = MIN_SDK_VERSION): DoctorReport {
  try {
    const out = execFileSync(
      pythonBin,
      ['-m', 'hivelogic.doctor', '--min-sdk', minSdk],
      {
        encoding: 'utf8',
        timeout: 15_000,
        env: process.env
      }
    ).trim()
    // doctor prints JSON on stdout; may exit 1 when not ok
    const line = out.split('\n').filter(Boolean).pop() || out
    return JSON.parse(line) as DoctorReport
  } catch (error) {
    const err = error as { stdout?: string; message?: string }
    const stdout = typeof err.stdout === 'string' ? err.stdout.trim() : ''
    if (stdout) {
      try {
        const line = stdout.split('\n').filter(Boolean).pop() || stdout
        return JSON.parse(line) as DoctorReport
      } catch {
        // fall through
      }
    }
    return {
      ok: false,
      python: null,
      executable: pythonBin,
      sdkVersion: null,
      minSdkRequired: minSdk,
      numpy: false,
      runtimeDeps: false,
      arch: process.arch,
      isVenv: false,
      errors: ['doctor_failed', String(err.message || error)]
    }
  }
}

export function installSdkEditable(pythonBin: string, packageRoot: string): void {
  if (!isVirtualEnv(pythonBin)) {
    throw new Error('拒绝安装：当前解释器不是虚拟环境。请先「一键创建 venv」。')
  }
  execFileSync(pythonBin, ['-m', 'pip', 'install', '-e', packageRoot], {
    cwd: packageRoot,
    stdio: 'inherit',
    timeout: 180_000,
    env: process.env
  })
}

export type CreateVenvResult = {
  venvPython: string
  venvDir: string
}

/**
 * Create a venv using `basePython` as the base interpreter.
 * Default target: `<sdk>/.venv`.
 */
export function createVenv(opts: {
  basePython: string
  packageRoot: string
  targetDir?: string
}): CreateVenvResult {
  const { basePython, packageRoot } = opts
  if (!existsSync(basePython)) {
    throw new Error(`base Python 不存在: ${basePython}`)
  }
  const venvDir = opts.targetDir ? resolve(opts.targetDir) : join(packageRoot, '.venv')
  const result = spawnSync(basePython, ['-m', 'venv', venvDir], {
    encoding: 'utf8',
    timeout: 120_000,
    env: process.env
  })
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `venv 创建失败 (code ${result.status})`)
  }
  const unix = join(venvDir, 'bin', 'python')
  const win = join(venvDir, 'Scripts', 'python.exe')
  const py = existsSync(unix) ? unix : existsSync(win) ? win : null
  if (!py) {
    throw new Error(`venv 已创建但找不到 python: ${venvDir}`)
  }
  return { venvPython: py, venvDir }
}

export function listCandidateInterpreters(packageRoot: string | null): string[] {
  const found = new Set<string>()
  if (packageRoot) {
    const v = venvPythonAt(packageRoot)
    if (v) found.add(v)
  }
  const stored = loadStoredPythonPath()
  if (stored) found.add(stored)
  const which = process.platform === 'win32' ? 'where' : 'which'
  for (const name of ['python3', 'python']) {
    try {
      const out = execFileSync(which, [name], { encoding: 'utf8', timeout: 3_000 }).trim()
      for (const line of out.split('\n')) {
        const p = line.trim()
        if (p && existsSync(p)) found.add(p)
      }
    } catch {
      // ignore
    }
  }
  return [...found]
}

export function assertPackageRootLooksValid(packageRoot: string): boolean {
  try {
    return statSync(packageRoot).isDirectory() && existsSync(join(packageRoot, 'pyproject.toml'))
  } catch {
    return false
  }
}

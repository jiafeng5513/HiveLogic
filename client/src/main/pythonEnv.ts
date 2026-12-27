/**
 * Python interpreter registry, doctor, env create, SDK install.
 * Does not redistribute CPython — user-supplied interpreters only.
 */
import { app, dialog, BrowserWindow } from 'electron'
import { execFileSync, spawn, spawnSync } from 'child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  statSync
} from 'fs'
import { dirname, join, resolve, basename } from 'path'
import { randomUUID } from 'crypto'

export const MIN_SDK_VERSION = '0.3.0'

/** Force UTF-8 stdio so Windows GBK consoles do not garble Python logs. */
export function pythonProcessEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ...extra,
    PYTHONUNBUFFERED: '1',
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1'
  }
}

function decodeChildOutput(chunk: Buffer | string): string {
  if (typeof chunk === 'string') return chunk
  const utf8 = chunk.toString('utf8')
  if (process.platform !== 'win32' || !utf8.includes('\uFFFD')) return utf8
  try {
    return new TextDecoder('gbk').decode(chunk)
  } catch {
    return utf8
  }
}

function execFileText(
  command: string,
  args: string[],
  opts: { timeout: number; env?: NodeJS.ProcessEnv; maxBuffer?: number }
): string {
  // On Windows, execFileSync inherits stderr unless stdio is piped, so tool
  // messages such as `where` "file not found" leak into the parent console.
  const raw = execFileSync(command, args, {
    timeout: opts.timeout,
    env: opts.env ?? process.env,
    maxBuffer: opts.maxBuffer,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  return decodeChildOutput(raw)
}

export type InterpreterKind = 'python' | 'venv' | 'conda' | 'uv'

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

export type InterpreterEntry = {
  id: string
  path: string
  kind: InterpreterKind
  label: string
  version: string | null
  isolated: boolean
  gateOk: boolean
  errors: string[]
}

export type PythonEnvSnapshot = {
  selectedPython: string | null
  packageRoot: string | null
  doctor: DoctorReport | null
  lastError: string | null
  gateOpen: boolean
  interpreters: InterpreterEntry[]
}

type StoredInterpreter = {
  id: string
  path: string
  kind: InterpreterKind
  label?: string
}

type StoredEnv = {
  selectedPython?: string | null
  interpreters?: StoredInterpreter[]
}

function envStorePath(): string {
  return join(app.getPath('userData'), 'python-env.json')
}

function readStore(): StoredEnv {
  try {
    const raw = readFileSync(envStorePath(), 'utf8')
    return JSON.parse(raw) as StoredEnv
  } catch {
    return {}
  }
}

function writeStore(data: StoredEnv): void {
  mkdirSync(dirname(envStorePath()), { recursive: true })
  writeFileSync(envStorePath(), JSON.stringify(data, null, 2), 'utf8')
}

export function loadStoredPythonPath(): string | null {
  const p = readStore().selectedPython?.trim()
  if (p && existsSync(p)) return p
  return null
}

export function saveStoredPythonPath(pythonPath: string | null): void {
  const store = readStore()
  store.selectedPython = pythonPath
  writeStore(store)
}

function loadRegistered(): StoredInterpreter[] {
  const list = readStore().interpreters || []
  return list.filter((i) => i.path && existsSync(i.path))
}

function saveRegistered(list: StoredInterpreter[]): void {
  const store = readStore()
  store.interpreters = list
  writeStore(store)
}

function findRepoSdkRoot(start: string): string | null {
  let current = resolve(start)
  for (let i = 0; i < 8; i++) {
    const candidate = join(current, 'sdk')
    if (existsSync(join(candidate, 'pyproject.toml'))) return candidate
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

export function venvPythonAt(dir: string): string | null {
  const unix = join(dir, 'bin', 'python')
  const win = join(dir, 'Scripts', 'python.exe')
  if (existsSync(unix)) return unix
  if (existsSync(win)) return win
  // allow pointing at env root that already is packageRoot/.venv style
  const nestedUnix = join(dir, '.venv', 'bin', 'python')
  const nestedWin = join(dir, '.venv', 'Scripts', 'python.exe')
  if (existsSync(nestedUnix)) return nestedUnix
  if (existsSync(nestedWin)) return nestedWin
  return null
}

export function sdkDefaultVenvPython(packageRoot: string): string | null {
  return venvPythonAt(join(packageRoot, '.venv'))
}

/** Prefer env override, stored path, else sdk/.venv. Never silently use system python. */
export function resolveSelectedPython(packageRoot: string | null): string | null {
  const fromEnv = process.env.HIVELOGIC_PYTHON?.trim()
  if (fromEnv && existsSync(fromEnv)) return fromEnv

  const stored = loadStoredPythonPath()
  if (stored) return stored

  if (packageRoot) {
    const venv = sdkDefaultVenvPython(packageRoot)
    if (venv) {
      ensureRegistered(venv, 'venv', 'sdk/.venv')
      saveStoredPythonPath(venv)
      return venv
    }
  }

  return null
}

/**
 * 隔离环境：venv（base_prefix / pyvenv.cfg）或 conda（prefix 下有 conda-meta）。
 * 注意：不能靠进程里的 CONDA_PREFIX（可能是父 shell 残留，会误判裸解释器）。
 */
const ISOLATION_PROBE = `
import sys, json
from pathlib import Path
prefix = Path(sys.prefix)
venv = getattr(sys, "base_prefix", sys.prefix) != sys.prefix or hasattr(sys, "real_prefix")
cfg = (prefix / "pyvenv.cfg").is_file()
conda = (prefix / "conda-meta").is_dir()
print(json.dumps({
  "isolated": bool(venv or cfg or conda),
  "conda": conda,
  "venv": bool(venv or cfg),
  "version": ".".join(map(str, sys.version_info[:3])),
}))
`

function pathLooksIsolated(pythonBin: string): boolean {
  const lower = pythonBin.toLowerCase()
  return (
    lower.includes('/.venv/') ||
    lower.includes('\\.venv\\') ||
    lower.includes('/envs/') ||
    lower.includes('\\envs\\') ||
    existsSync(join(dirname(dirname(pythonBin)), 'conda-meta')) ||
    existsSync(join(dirname(dirname(pythonBin)), 'pyvenv.cfg'))
  )
}

export function isVirtualEnv(pythonBin: string): boolean {
  try {
    const out = execFileText(pythonBin, ['-c', ISOLATION_PROBE], {
      timeout: 8_000,
      env: pythonProcessEnv()
    }).trim()
    const parsed = JSON.parse(out) as { isolated?: boolean }
    return !!parsed.isolated
  } catch {
    return pathLooksIsolated(pythonBin)
  }
}

function kindFromPath(pythonBin: string): InterpreterKind {
  const lower = pythonBin.toLowerCase()
  const prefix = dirname(dirname(pythonBin))
  if (existsSync(join(prefix, 'conda-meta'))) return 'conda'
  if (lower.includes('/envs/') || lower.includes('\\envs\\')) return 'conda'
  if (existsSync(join(prefix, 'pyvenv.cfg')) || lower.includes('/.venv/') || lower.includes('\\.venv\\')) {
    if (lower.includes('/uv/') || lower.includes('\\uv\\')) return 'uv'
    return 'venv'
  }
  if (lower.includes('/uv/') || lower.includes('\\uv\\')) return 'uv'
  return 'python'
}

export function detectKind(pythonBin: string): InterpreterKind {
  const lower = pythonBin.toLowerCase()
  try {
    const out = execFileText(pythonBin, ['-c', ISOLATION_PROBE], {
      timeout: 8_000,
      env: pythonProcessEnv()
    }).trim()
    const parsed = JSON.parse(out) as { conda?: boolean; venv?: boolean }
    if (parsed.conda) return 'conda'
    if (parsed.venv) {
      if (lower.includes('/uv/') || lower.includes('\\uv\\')) return 'uv'
      return 'venv'
    }
  } catch {
    // fall through to path heuristics
  }
  if (lower.includes('/envs/') || lower.includes('\\envs\\') || lower.includes('miniforge') || lower.includes('anaconda') || lower.includes('miniconda')) {
    if (existsSync(join(dirname(dirname(pythonBin)), 'conda-meta'))) return 'conda'
  }
  if (lower.includes('conda') || lower.includes('/envs/') || lower.includes('\\envs\\')) {
    return 'conda'
  }
  if (lower.includes('/.venv/') || lower.includes('\\.venv\\') || lower.includes('pyvenv.cfg')) {
    return 'venv'
  }
  if (lower.includes('/uv/') || lower.includes('\\uv\\')) return 'uv'
  if (isVirtualEnv(pythonBin)) return 'venv'
  return 'python'
}

function quickMeta(pythonBin: string): { version: string | null; isolated: boolean } {
  try {
    const out = execFileText(pythonBin, ['-c', ISOLATION_PROBE], {
      timeout: 8_000,
      env: pythonProcessEnv()
    }).trim()
    const parsed = JSON.parse(out) as { version?: string; isolated?: boolean }
    return { version: parsed.version ?? null, isolated: !!parsed.isolated }
  } catch {
    return { version: null, isolated: pathLooksIsolated(pythonBin) }
  }
}

export function runDoctor(pythonBin: string, minSdk = MIN_SDK_VERSION): DoctorReport {
  try {
    const out = execFileText(pythonBin, ['-m', 'hivelogic.doctor', '--min-sdk', minSdk], {
      timeout: 15_000,
      env: pythonProcessEnv()
    }).trim()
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

function seedRegistered(path: string, kind: InterpreterKind, label?: string): void {
  const list = loadRegistered()
  if (list.some((i) => i.path === path)) return
  ensureRegistered(path, kind, label)
}

function ensureRegistered(path: string, kind: InterpreterKind, label?: string): StoredInterpreter {
  const list = loadRegistered()
  const existing = list.find((i) => i.path === path)
  if (existing) {
    existing.kind = kind
    if (label) existing.label = label
    saveRegistered(list)
    return existing
  }
  const entry: StoredInterpreter = {
    id: randomUUID(),
    path,
    kind,
    label: label || basename(dirname(path))
  }
  list.push(entry)
  saveRegistered(list)
  return entry
}

function whichAll(name: string): string[] {
  const cmd = process.platform === 'win32' ? 'where.exe' : 'which'
  try {
    const out = execFileText(cmd, [name], { timeout: 3_000 }).trim()
    return out
      .split('\n')
      .map((l) => l.trim())
      .filter((p) => p && existsSync(p))
  } catch {
    return []
  }
}

function looksLikePythonExecutable(p: string): boolean {
  const base = basename(p).toLowerCase()
  return base === 'python' || base === 'python.exe' || /^python\d/.test(base)
}

/** Base interpreters for Virtualenv（不含 conda/uv 管理器本身） */
export function listDiscoveredBases(packageRoot: string | null): string[] {
  const found = new Set<string>()
  for (const name of ['python3', 'python3.13', 'python3.12', 'python3.11', 'python']) {
    for (const p of whichAll(name)) {
      if (looksLikePythonExecutable(p)) found.add(p)
    }
  }
  for (const p of [
    '/opt/homebrew/bin/python3',
    '/opt/homebrew/bin/python3.13',
    '/opt/homebrew/bin/python3.12',
    '/usr/local/bin/python3'
  ]) {
    if (existsSync(p)) found.add(p)
  }
  // Prefer non-venv bases first in UI: still include sdk/.venv at end if present
  if (packageRoot) {
    const v = sdkDefaultVenvPython(packageRoot)
    if (v) found.add(v)
  }
  return [...found].filter((p) => !basename(p).toLowerCase().includes('conda'))
}

export function discoverCondaExecutable(): string | null {
  for (const p of whichAll('conda')) return p
  const home = process.env.HOME || ''
  const candidates = [
    join(home, 'miniforge3/bin/conda'),
    join(home, 'mambaforge/bin/conda'),
    join(home, 'anaconda3/bin/conda'),
    join(home, 'miniconda3/bin/conda'),
    '/opt/homebrew/Caskroom/miniforge/base/bin/conda',
    '/usr/local/Caskroom/miniforge/base/bin/conda'
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return null
}

export function discoverUvExecutable(): string | null {
  for (const p of whichAll('uv')) return p
  const home = process.env.HOME || ''
  for (const p of [join(home, '.local/bin/uv'), '/opt/homebrew/bin/uv', '/usr/local/bin/uv']) {
    if (existsSync(p)) return p
  }
  return null
}

export function defaultCondaEnvName(): string {
  return 'hivelogic'
}

function sortPythonVersionsDesc(versions: Iterable<string>): string[] {
  return [...versions].sort((a, b) => {
    const pa = a.split('.').map((x) => parseInt(x, 10) || 0)
    const pb = b.split('.').map((x) => parseInt(x, 10) || 0)
    const n = Math.max(pa.length, pb.length)
    for (let i = 0; i < n; i++) {
      const d = (pb[i] || 0) - (pa[i] || 0)
      if (d) return d
    }
    return 0
  })
}

function toMajorMinor(version: string): string | null {
  const m = version.trim().match(/^(\d+)\.(\d+)/)
  if (!m) return null
  return `${m[1]}.${m[2]}`
}

type VersionListResult = {
  versions: string[]
  source: 'uv' | 'conda-cache' | 'conda-pkgs' | 'empty'
  toolPath: string | null
  error: string | null
}

const versionListCache = new Map<string, { result: VersionListResult; at: number }>()
const VERSION_CACHE_TTL_MS = 10 * 60_000

export function listUvPythonVersions(uvPath?: string): VersionListResult {
  const raw = (uvPath || discoverUvExecutable() || '').trim()
  const toolPath = raw ? resolve(raw) : null
  const cacheKey = `uv:${toolPath || ''}`
  const cached = versionListCache.get(cacheKey)
  if (cached && Date.now() - cached.at < VERSION_CACHE_TTL_MS) return cached.result

  if (!toolPath || !existsSync(toolPath)) {
    const result: VersionListResult = {
      versions: [],
      source: 'empty',
      toolPath,
      error: '找不到 uv 可执行文件'
    }
    return result
  }

  try {
    const out = execFileText(toolPath, ['python', 'list', '--output-format', 'json'], {
      timeout: 20_000,
      env: pythonProcessEnv(),
      maxBuffer: 8 * 1024 * 1024
    })
    const parsed = JSON.parse(out) as Array<{
      version?: string
      version_parts?: { major?: number; minor?: number }
      implementation?: string
      variant?: string
    }>
    const set = new Set<string>()
    for (const item of parsed) {
      if (item.implementation && item.implementation !== 'cpython') continue
      if (item.variant && item.variant !== 'default') continue
      let mm: string | null = null
      if (item.version_parts?.major != null && item.version_parts?.minor != null) {
        mm = `${item.version_parts.major}.${item.version_parts.minor}`
      } else if (item.version) {
        mm = toMajorMinor(item.version)
      }
      if (mm) set.add(mm)
    }
    const result: VersionListResult = {
      versions: sortPythonVersionsDesc(set),
      source: set.size ? 'uv' : 'empty',
      toolPath,
      error: set.size ? null : 'uv 未返回可用 Python 版本'
    }
    versionListCache.set(cacheKey, { result, at: Date.now() })
    return result
  } catch (error) {
    const result: VersionListResult = {
      versions: [],
      source: 'empty',
      toolPath,
      error: `探测 uv Python 版本失败: ${String((error as Error).message || error)}`
    }
    return result
  }
}

function collectPythonVersionsFromCondaCache(condaRoot: string): string[] {
  const cacheDir = join(condaRoot, 'pkgs', 'cache')
  if (!existsSync(cacheDir)) return []
  const set = new Set<string>()
  let entries: string[] = []
  try {
    entries = readdirSync(cacheDir)
  } catch {
    return []
  }
  for (const name of entries) {
    if (!name.endsWith('.json') || name.endsWith('.info.json')) continue
    const file = join(cacheDir, name)
    try {
      const raw = readFileSync(file, 'utf8')
      const data = JSON.parse(raw) as {
        packages?: Record<string, { name?: string; version?: string }>
        'packages.conda'?: Record<string, { name?: string; version?: string }>
      }
      const bags = [data.packages, data['packages.conda']]
      for (const bag of bags) {
        if (!bag) continue
        for (const meta of Object.values(bag)) {
          if (!meta || meta.name !== 'python' || !meta.version) continue
          const mm = toMajorMinor(meta.version)
          if (mm) set.add(mm)
        }
      }
    } catch {
      // skip corrupt cache shard
    }
  }
  return sortPythonVersionsDesc(set)
}

function collectPythonVersionsFromCondaPkgsDir(condaRoot: string): string[] {
  const pkgsDir = join(condaRoot, 'pkgs')
  if (!existsSync(pkgsDir)) return []
  const set = new Set<string>()
  try {
    for (const name of readdirSync(pkgsDir)) {
      const m = name.match(/^python-(\d+\.\d+)/)
      if (m) set.add(m[1])
    }
  } catch {
    return []
  }
  return sortPythonVersionsDesc(set)
}

export function listCondaPythonVersions(condaPath?: string): VersionListResult {
  const raw = (condaPath || discoverCondaExecutable() || '').trim()
  const toolPath = raw ? resolve(raw) : null
  const cacheKey = `conda:${toolPath || ''}`
  const cached = versionListCache.get(cacheKey)
  if (cached && Date.now() - cached.at < VERSION_CACHE_TTL_MS) return cached.result

  if (!toolPath || !existsSync(toolPath)) {
    return {
      versions: [],
      source: 'empty',
      toolPath,
      error: '找不到 conda 可执行文件'
    }
  }

  const condaRoot = condaRootFromExecutable(toolPath)
  try {
    const fromCache = collectPythonVersionsFromCondaCache(condaRoot)
    if (fromCache.length) {
      const result: VersionListResult = {
        versions: fromCache,
        source: 'conda-cache',
        toolPath,
        error: null
      }
      versionListCache.set(cacheKey, { result, at: Date.now() })
      return result
    }
    const fromPkgs = collectPythonVersionsFromCondaPkgsDir(condaRoot)
    const result: VersionListResult = {
      versions: fromPkgs,
      source: fromPkgs.length ? 'conda-pkgs' : 'empty',
      toolPath,
      error: fromPkgs.length
        ? null
        : '未能从 conda 本地缓存读取 Python 版本（可先在终端执行一次 conda search python）'
    }
    versionListCache.set(cacheKey, { result, at: Date.now() })
    return result
  } catch (error) {
    return {
      versions: [],
      source: 'empty',
      toolPath,
      error: `探测 conda Python 版本失败: ${String((error as Error).message || error)}`
    }
  }
}

export function listManagedPythonVersions(opts: {
  kind: 'conda' | 'uv'
  toolPath?: string
}): VersionListResult {
  return opts.kind === 'uv'
    ? listUvPythonVersions(opts.toolPath)
    : listCondaPythonVersions(opts.toolPath)
}

export type ExistingCandidate = {
  path: string
  label: string
  version: string | null
  kind: InterpreterKind
  envRoot?: string | null
}

function classifyBareOrigin(pythonPath: string): string {
  const lower = pythonPath.toLowerCase()
  if (lower.includes('/opt/homebrew/') || lower.includes('/cellar/python')) return 'homebrew'
  if (lower.includes('/usr/local/cellar/python') || lower.includes('/usr/local/opt/python')) {
    return 'homebrew'
  }
  if (lower.startsWith('/usr/bin/') || lower.startsWith('/bin/')) return 'system'
  if (lower.includes('miniforge') || lower.includes('anaconda') || lower.includes('miniconda')) {
    return 'conda-base'
  }
  return 'local'
}

function realPathSafe(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

/** 系统/Homebrew 等裸解释器（排除 venv / conda env） */
export function discoverBarePythonCandidates(): ExistingCandidate[] {
  const paths = new Set<string>()
  for (const name of [
    'python3',
    'python3.15',
    'python3.14',
    'python3.13',
    'python3.12',
    'python3.11',
    'python3.10',
    'python3.9',
    'python'
  ]) {
    for (const p of whichAll(name)) {
      if (looksLikePythonExecutable(p)) paths.add(resolve(p))
    }
  }
  for (const p of [
    '/opt/homebrew/bin/python3',
    '/opt/homebrew/bin/python3.15',
    '/opt/homebrew/bin/python3.14',
    '/opt/homebrew/bin/python3.13',
    '/opt/homebrew/bin/python3.12',
    '/usr/local/bin/python3',
    '/usr/bin/python3',
    '/usr/bin/python'
  ]) {
    if (existsSync(p)) paths.add(resolve(p))
  }

  const seenReal = new Set<string>()
  const out: ExistingCandidate[] = []
  for (const p of paths) {
    if (!existsSync(p) || !looksLikePythonExecutable(p)) continue
    const lower = p.toLowerCase()
    if (lower.includes('/.venv/') || lower.includes('\\.venv\\')) continue
    if (lower.includes('/envs/') || lower.includes('\\envs\\')) continue
    if (basename(p).toLowerCase().includes('conda')) continue
    const real = realPathSafe(p)
    if (seenReal.has(real)) continue
    // skip if clearly inside a venv
    // 排除 venv / conda（含 base）：裸解释器列表只要系统/Homebrew 等
    const prefixDir = dirname(dirname(p))
    if (existsSync(join(prefixDir, 'pyvenv.cfg'))) continue
    if (existsSync(join(prefixDir, 'conda-meta'))) continue
    if (lower.includes('/.venv/') || lower.includes('/envs/')) continue
    seenReal.add(real)
    const meta = quickMeta(p)
    if (meta.isolated) continue
    const origin = classifyBareOrigin(p)
    const ver = meta.version ? `Python ${meta.version.split('.').slice(0, 2).join('.')}` : 'Python'
    out.push({
      path: p,
      label: `${ver} (${p}) ${origin}`,
      version: meta.version,
      kind: 'python',
      envRoot: null
    })
  }
  return out.sort((a, b) => (b.version || '').localeCompare(a.version || '', undefined, { numeric: true }))
}

function findVenvUnder(root: string, maxDepth = 3): string[] {
  const found: string[] = []
  const walk = (dir: string, depth: number): void => {
    if (depth > maxDepth || found.length >= 40) return
    let entries: string[] = []
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    if (entries.includes('pyvenv.cfg')) {
      const py = venvPythonAt(dir)
      if (py) found.push(py)
      return
    }
    if (entries.includes('.venv')) {
      const py = venvPythonAt(join(dir, '.venv'))
      if (py) found.push(py)
    }
    for (const name of entries) {
      if (name === 'node_modules' || name === '.git' || name === 'Library' || name.startsWith('.')) {
        if (name !== '.venv') continue
      }
      if (name === '.venv') continue
      const next = join(dir, name)
      try {
        if (statSync(next).isDirectory()) walk(next, depth + 1)
      } catch {
        // ignore
      }
    }
  }
  if (existsSync(root)) walk(root, 0)
  return found
}

/** Virtualenv / 常见 .venv */
export function discoverVenvCandidates(packageRoot: string | null): ExistingCandidate[] {
  const paths = new Set<string>()
  if (packageRoot) {
    const sdkV = sdkDefaultVenvPython(packageRoot)
    if (sdkV) paths.add(sdkV)
    for (const p of findVenvUnder(dirname(packageRoot), 2)) paths.add(p)
  }
  const home = process.env.HOME || ''
  for (const root of [
    join(home, 'WorkSpace/Projects'),
    join(home, 'PycharmProjects'),
    join(home, 'Projects'),
    process.cwd()
  ]) {
    for (const p of findVenvUnder(root, 2)) paths.add(p)
  }

  const out: ExistingCandidate[] = []
  for (const p of paths) {
    const meta = quickMeta(p)
    const envRoot = dirname(dirname(p))
    out.push({
      path: p,
      label: `Python ${meta.version || '?'} (${p}) virtualenv`,
      version: meta.version,
      kind: 'venv',
      envRoot
    })
  }
  return out
}

/** conda env list → 各 env 的 python */
export function discoverCondaEnvCandidates(condaPath?: string): {
  candidates: ExistingCandidate[]
  toolPath: string | null
  error: string | null
} {
  const raw = (condaPath || discoverCondaExecutable() || '').trim()
  const toolPath = raw ? resolve(raw) : null
  if (!toolPath || !existsSync(toolPath)) {
    return { candidates: [], toolPath, error: '找不到 conda 可执行文件' }
  }
  try {
    const out = execFileText(toolPath, ['env', 'list', '--json'], {
      timeout: 20_000,
      env: pythonProcessEnv(),
      maxBuffer: 4 * 1024 * 1024
    })
    const data = JSON.parse(out) as { envs?: string[]; root_prefix?: string }
    const envs = data.envs || []
    const candidates: ExistingCandidate[] = []
    for (const envRoot of envs) {
      const py = venvPythonAt(envRoot)
      if (!py) continue
      const meta = quickMeta(py)
      const name =
        data.root_prefix && resolve(envRoot) === resolve(data.root_prefix)
          ? 'base'
          : basename(envRoot)
      const label =
        name === 'base' ? `${envRoot} (base)` : `${name} — ${envRoot}`
      candidates.push({
        path: py,
        label,
        version: meta.version,
        kind: 'conda',
        envRoot
      })
    }
    return {
      candidates,
      toolPath,
      error: candidates.length ? null : '未找到 conda 环境'
    }
  } catch (error) {
    return {
      candidates: [],
      toolPath,
      error: `探测 conda 环境失败: ${String((error as Error).message || error)}`
    }
  }
}

/** uv：已安装解释器中的 venv + 常见项目 .venv */
export function discoverUvEnvCandidates(
  uvPath?: string,
  packageRoot: string | null = null
): {
  candidates: ExistingCandidate[]
  toolPath: string | null
  error: string | null
} {
  const raw = (uvPath || discoverUvExecutable() || '').trim()
  const toolPath = raw ? resolve(raw) : null
  if (!toolPath || !existsSync(toolPath)) {
    return { candidates: [], toolPath, error: '找不到 uv 可执行文件' }
  }

  const paths = new Set<string>()
  try {
    const out = execFileText(toolPath, ['python', 'list', '--only-installed', '--output-format', 'json'], {
      timeout: 20_000,
      env: pythonProcessEnv(),
      maxBuffer: 8 * 1024 * 1024
    })
    const parsed = JSON.parse(out) as Array<{ path?: string | null }>
    for (const item of parsed) {
      const p = item.path?.trim()
      if (!p || !existsSync(p)) continue
      const lower = p.toLowerCase()
      // prefer virtual environments; also keep managed installs that look like envs
      if (lower.includes('/.venv/') || lower.includes('\\.venv\\') || lower.includes('/venv/')) {
        paths.add(resolve(p))
      } else if (existsSync(join(dirname(dirname(p)), 'pyvenv.cfg'))) {
        paths.add(resolve(p))
      }
    }
  } catch {
    // fall through to filesystem scan
  }

  for (const c of discoverVenvCandidates(packageRoot)) {
    paths.add(c.path)
  }

  const candidates: ExistingCandidate[] = []
  const seen = new Set<string>()
  for (const p of paths) {
    const real = realPathSafe(p)
    if (seen.has(real)) continue
    seen.add(real)
    const meta = quickMeta(p)
    candidates.push({
      path: p,
      label: `Python ${meta.version || '?'} (${p}) virtual environment`,
      version: meta.version,
      kind: 'uv',
      envRoot: dirname(dirname(p))
    })
  }
  return {
    candidates,
    toolPath,
    error: candidates.length ? null : '未找到 uv / virtualenv 环境'
  }
}

export function discoverExistingCandidates(opts: {
  kind: 'python' | 'venv' | 'conda' | 'uv'
  toolPath?: string
  packageRoot?: string | null
}): {
  candidates: ExistingCandidate[]
  toolPath: string | null
  error: string | null
} {
  const packageRoot = opts.packageRoot ?? resolveSdkPackageRoot()
  if (opts.kind === 'python') {
    const candidates = discoverBarePythonCandidates()
    return {
      candidates,
      toolPath: null,
      error: candidates.length ? null : '未找到系统 Python 解释器'
    }
  }
  if (opts.kind === 'venv') {
    const candidates = discoverVenvCandidates(packageRoot)
    return {
      candidates,
      toolPath: null,
      error: candidates.length ? null : '未找到 Virtualenv（可浏览选择）'
    }
  }
  if (opts.kind === 'conda') {
    return discoverCondaEnvCandidates(opts.toolPath)
  }
  return discoverUvEnvCandidates(opts.toolPath, packageRoot)
}

export function probeEnvLocation(location: string): {
  path: string
  hasPython: boolean
  python: string | null
} {
  const abs = resolve(location.trim())
  const python = existsSync(abs) ? venvPythonAt(abs) : null
  return { path: abs, hasPython: !!python, python }
}

function condaRootFromExecutable(condaPath: string): string {
  // .../bin/conda → root
  return dirname(dirname(resolve(condaPath)))
}

function resolveCondaEnvPython(condaPath: string, name: string): string | null {
  const root = condaRootFromExecutable(condaPath)
  return venvPythonAt(join(root, 'envs', name))
}

function execText(
  command: string,
  args: string[],
  timeoutMs: number
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: pythonProcessEnv(),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      reject(new Error(`timeout ${timeoutMs}ms`))
    }, timeoutMs)
    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdout += String(chunk)
    })
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr += String(chunk)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
  })
}

async function quickMetaAsync(pythonBin: string): Promise<{ version: string | null; isolated: boolean }> {
  try {
    const { stdout } = await execText(pythonBin, ['-c', ISOLATION_PROBE], 8_000)
    const parsed = JSON.parse(stdout.trim()) as { version?: string; isolated?: boolean }
    return { version: parsed.version ?? null, isolated: !!parsed.isolated }
  } catch {
    return { version: null, isolated: pathLooksIsolated(pythonBin) }
  }
}

export async function runDoctorAsync(
  pythonBin: string,
  minSdk = MIN_SDK_VERSION
): Promise<DoctorReport> {
  try {
    const { stdout } = await execText(
      pythonBin,
      ['-m', 'hivelogic.doctor', '--min-sdk', minSdk],
      15_000
    )
    const line = stdout.trim().split('\n').filter(Boolean).pop() || ''
    if (!line) throw new Error('doctor 无输出')
    return JSON.parse(line) as DoctorReport
  } catch (error) {
    return {
      ok: false,
      python: null,
      executable: pythonBin,
      sdkVersion: null,
      minSdkRequired: minSdk,
      numpy: false,
      runtimeDeps: false,
      arch: process.arch,
      isVenv: pathLooksIsolated(pythonBin),
      errors: ['doctor_failed', String((error as Error).message || error)]
    }
  }
}

const doctorCache = new Map<string, DoctorReport>()

export function cachedDoctor(pythonBin: string): DoctorReport | null {
  return doctorCache.get(pythonBin) ?? null
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      out[index] = await fn(items[index])
    }
  })
  await Promise.all(workers)
  return out
}

/** 登记项检查走异步 spawn，避免 execFileSync 堵住 Electron 主进程。 */
export async function buildInterpreterEntries(
  packageRoot: string | null,
  selectedPython: string | null
): Promise<InterpreterEntry[]> {
  if (packageRoot) {
    const v = sdkDefaultVenvPython(packageRoot)
    if (v) seedRegistered(v, 'venv', 'sdk/.venv')
  }

  if (selectedPython && existsSync(selectedPython)) {
    seedRegistered(selectedPython, kindFromPath(selectedPython))
  }

  const list = loadRegistered()
  return mapPool(list, 2, async (item) => {
    const [meta, doctor] = await Promise.all([
      quickMetaAsync(item.path),
      runDoctorAsync(item.path)
    ])
    doctorCache.set(item.path, doctor)
    const isolated = meta.isolated || doctor.isVenv
    const kind = item.kind === 'python' && isolated ? kindFromPath(item.path) : item.kind
    return {
      id: item.id,
      path: item.path,
      kind,
      label: item.label || basename(item.path),
      version: doctor.python || meta.version,
      isolated,
      gateOk: doctor.ok,
      errors: doctor.errors || []
    }
  })
}

export function addExistingInterpreter(opts: {
  path: string
  kind?: InterpreterKind
  label?: string
  select?: boolean
}): InterpreterEntry {
  const abs = resolve(opts.path.trim())
  if (!existsSync(abs)) {
    throw new Error(`路径不存在: ${abs}`)
  }
  // If user picked an env directory, resolve to python binary
  let pythonPath = abs
  if (statSync(abs).isDirectory()) {
    const resolved = venvPythonAt(abs)
    if (!resolved) {
      throw new Error(`目录中找不到 python 可执行文件: ${abs}`)
    }
    pythonPath = resolved
  }
  const kind = opts.kind || detectKind(pythonPath)
  if (kind === 'python' && !isVirtualEnv(pythonPath)) {
    // bare python allowed in list for use as base / doctor, but gate will fail until SDK in isolated env
  }
  const stored = ensureRegistered(pythonPath, kind, opts.label)
  if (opts.select !== false) {
    saveStoredPythonPath(pythonPath)
  }
  return {
    id: stored.id,
    path: pythonPath,
    kind,
    label: stored.label || basename(pythonPath),
    version: null,
    isolated: pathLooksIsolated(pythonPath) || kind !== 'python',
    gateOk: false,
    errors: []
  }
}

export function removeInterpreter(id: string): void {
  const list = loadRegistered().filter((i) => i.id !== id)
  const store = readStore()
  const removed = (store.interpreters || []).find((i) => i.id === id)
  store.interpreters = list
  if (removed && store.selectedPython === removed.path) {
    store.selectedPython = list[0]?.path ?? null
  }
  writeStore(store)
}

function emitPipChunk(
  onLine: ((line: string) => void) | undefined,
  chunk: Buffer | string,
  carry: { buf: string }
): void {
  carry.buf += String(chunk)
  const parts = carry.buf.split(/\r?\n/)
  carry.buf = parts.pop() || ''
  for (const part of parts) {
    const line = part.replace(/\r/g, '').trimEnd()
    if (line) onLine?.(line)
  }
}

function runPip(
  pythonBin: string,
  args: string[],
  opts: {
    cwd?: string
    timeoutMs: number
    failLabel: string
    onLine?: (line: string) => void
  }
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin, ['-m', 'pip', ...args], {
      cwd: opts.cwd,
      env: pythonProcessEnv({ PIP_DISABLE_PIP_VERSION_CHECK: '1' }),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    const outCarry = { buf: '' }
    const errCarry = { buf: '' }
    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdout += String(chunk)
      emitPipChunk(opts.onLine, chunk, outCarry)
    })
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr += String(chunk)
      emitPipChunk(opts.onLine, chunk, errCarry)
    })
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      reject(new Error(`${opts.failLabel}超时`))
    }, opts.timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (outCarry.buf.trim()) opts.onLine?.(outCarry.buf.trim())
      if (errCarry.buf.trim()) opts.onLine?.(errCarry.buf.trim())
      if (code === 0) {
        resolve()
        return
      }
      const detail = (stderr || stdout).trim()
      reject(new Error(detail || `${opts.failLabel}失败 (code ${code})`))
    })
  })
}

/** 异步 pip install，避免阻塞 Electron 主进程导致 UI 卡死 */
export function installSdkEditable(
  pythonBin: string,
  packageRoot: string,
  onLine?: (line: string) => void
): Promise<void> {
  if (!isVirtualEnv(pythonBin)) {
    return Promise.reject(
      new Error('拒绝安装：当前解释器不是隔离环境（venv/conda/uv）。请先新建或改选隔离环境。')
    )
  }
  return runPip(pythonBin, ['install', '-e', packageRoot], {
    cwd: packageRoot,
    timeoutMs: 180_000,
    failLabel: '安装 hivelogic',
    onLine
  })
}

/** 异步 pip uninstall，便于反复验收安装流程 */
export function uninstallSdkPackage(
  pythonBin: string,
  onLine?: (line: string) => void
): Promise<void> {
  if (!isVirtualEnv(pythonBin)) {
    return Promise.reject(
      new Error('拒绝卸载：当前解释器不是隔离环境（venv/conda/uv）。')
    )
  }
  return runPip(pythonBin, ['uninstall', '-y', 'hivelogic'], {
    timeoutMs: 60_000,
    failLabel: '卸载 hivelogic',
    onLine
  })
}

export type CreateEnvOptions = {
  kind: 'venv' | 'conda' | 'uv'
  installSdk?: boolean
  overrideExisting?: boolean
  basePython?: string
  location?: string
  inheritSitePackages?: boolean
  condaPath?: string
  condaName?: string
  pythonVersion?: string
  uvPath?: string
}

export type CreateEnvResult = {
  venvPython: string
  venvDir: string
}

function resolvePythonInEnv(venvDir: string): string {
  const py = venvPythonAt(venvDir)
  if (!py) throw new Error(`环境已创建但找不到 python: ${venvDir}`)
  return py
}

/** 目录自身是环境根（pyvenv / conda-meta / 直接的 bin/python），不是「下面挂了一个 .venv」。 */
function isEnvRoot(dir: string): boolean {
  return (
    existsSync(join(dir, 'pyvenv.cfg')) ||
    existsSync(join(dir, 'conda-meta')) ||
    existsSync(join(dir, 'bin', 'python')) ||
    existsSync(join(dir, 'Scripts', 'python.exe'))
  )
}

function hasNestedVenv(dir: string): boolean {
  return (
    existsSync(join(dir, '.venv', 'bin', 'python')) ||
    existsSync(join(dir, '.venv', 'Scripts', 'python.exe'))
  )
}

function ensureLocationFree(venvDir: string, override: boolean | undefined): void {
  if (!isEnvRoot(venvDir) && hasNestedVenv(venvDir)) {
    throw new Error(
      `「${venvDir}」里面已有 .venv，但自身不是环境根。请把 Location 指到该 .venv，或另选空目录。不会删除这个目录。`
    )
  }
  if (!isEnvRoot(venvDir)) return
  if (!override) {
    throw new Error(`目标位置已有环境: ${venvDir}`)
  }
  rmSync(venvDir, { recursive: true, force: true })
}

function createVenvEnv(opts: CreateEnvOptions): CreateEnvResult {
  const basePython = resolve((opts.basePython || '').trim())
  const venvDir = resolve((opts.location || '').trim())
  if (!basePython || !existsSync(basePython)) {
    throw new Error(`Base Python 不存在: ${opts.basePython || '(空)'}`)
  }
  if (!venvDir) throw new Error('请指定 Location')
  ensureLocationFree(venvDir, opts.overrideExisting)

  const args = ['-m', 'venv', venvDir]
  if (opts.inheritSitePackages) args.splice(2, 0, '--system-site-packages')

  const result = spawnSync(basePython, args, {
    encoding: 'utf8',
    timeout: 120_000,
    env: pythonProcessEnv(),
    windowsHide: true
  })
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `venv 创建失败 (code ${result.status})`)
  }
  return { venvPython: resolvePythonInEnv(venvDir), venvDir }
}

function createUvEnv(opts: CreateEnvOptions): CreateEnvResult {
  const rawUv = (opts.uvPath || discoverUvExecutable() || '').trim()
  const uvBin = rawUv ? resolve(rawUv) : ''
  const venvDir = resolve((opts.location || '').trim())
  const version = (opts.pythonVersion || '').trim()
  if (!uvBin || !existsSync(uvBin)) {
    throw new Error(`uv 可执行文件不存在: ${opts.uvPath || '(空)'}`)
  }
  if (!venvDir) throw new Error('请指定 Location')
  if (!version) throw new Error('请选择 Python version')
  ensureLocationFree(venvDir, opts.overrideExisting)

  const args = ['venv', venvDir, '--python', version]
  if (opts.inheritSitePackages) args.push('--system-site-packages')

  const result = spawnSync(uvBin, args, {
    encoding: 'utf8',
    timeout: 180_000,
    env: pythonProcessEnv(),
    windowsHide: true
  })
  if (result.status !== 0) {
    throw new Error(
      result.stderr || result.stdout || `uv venv 失败 (code ${result.status})。请确认已安装 uv。`
    )
  }
  return { venvPython: resolvePythonInEnv(venvDir), venvDir }
}

function createCondaEnv(opts: CreateEnvOptions): CreateEnvResult {
  const rawConda = (opts.condaPath || discoverCondaExecutable() || '').trim()
  const condaBin = rawConda ? resolve(rawConda) : ''
  const name = (opts.condaName || '').trim()
  const version = (opts.pythonVersion || '').trim()
  if (!condaBin || !existsSync(condaBin)) {
    throw new Error(`conda 可执行文件不存在: ${opts.condaPath || '(空)'}`)
  }
  if (!name) throw new Error('请填写 Conda 环境 Name')
  if (!version) throw new Error('请选择 Python version')

  const existing = resolveCondaEnvPython(condaBin, name)
  if (existing) {
    if (!opts.overrideExisting) {
      throw new Error(`Conda 环境已存在: ${name}`)
    }
    const rm = spawnSync(condaBin, ['env', 'remove', '-n', name, '-y'], {
      encoding: 'utf8',
      timeout: 120_000,
      env: pythonProcessEnv(),
      windowsHide: true
    })
    if (rm.status !== 0) {
      throw new Error(rm.stderr || rm.stdout || `无法移除已有 conda 环境 ${name}`)
    }
  }

  const result = spawnSync(condaBin, ['create', '-n', name, `python=${version}`, '-y'], {
    encoding: 'utf8',
    timeout: 300_000,
    env: pythonProcessEnv(),
    windowsHide: true
  })
  if (result.status !== 0) {
    throw new Error(
      result.stderr || result.stdout || `conda create 失败 (code ${result.status})。请确认已安装 conda。`
    )
  }

  const venvPython = resolveCondaEnvPython(condaBin, name)
  if (!venvPython) {
    throw new Error(`conda 环境已创建但找不到 python: ${name}`)
  }
  const venvDir = dirname(dirname(venvPython))
  return { venvPython, venvDir }
}

export async function createManagedEnv(opts: CreateEnvOptions): Promise<CreateEnvResult> {
  let created: CreateEnvResult
  if (opts.kind === 'venv') created = createVenvEnv(opts)
  else if (opts.kind === 'uv') created = createUvEnv(opts)
  else if (opts.kind === 'conda') created = createCondaEnv(opts)
  else throw new Error(`不支持的环境类型: ${(opts as CreateEnvOptions).kind}`)

  const label =
    opts.kind === 'conda' ? (opts.condaName || '').trim() || basename(created.venvDir) : basename(created.venvDir)
  ensureRegistered(created.venvPython, opts.kind, label)
  saveStoredPythonPath(created.venvPython)

  if (opts.installSdk !== false) {
    const packageRoot = resolveSdkPackageRoot()
    if (packageRoot) {
      await installSdkEditable(created.venvPython, packageRoot)
    }
  }

  return created
}

/** @deprecated use createManagedEnv */
export async function createVenv(opts: {
  basePython: string
  packageRoot: string
  targetDir?: string
}): Promise<CreateEnvResult> {
  return createManagedEnv({
    kind: 'venv',
    basePython: opts.basePython,
    location: opts.targetDir || join(opts.packageRoot, '.venv'),
    installSdk: false
  })
}

export async function pickPythonExecutable(): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow()
  const options: Electron.OpenDialogOptions = {
    title: '选择 Python 可执行文件',
    properties: ['openFile'],
    message: '选择 python / python3 可执行文件'
  }
  const result = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths[0]) return null
  return result.filePaths[0]
}

export async function pickDirectory(title = '选择目录'): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow()
  const options: Electron.OpenDialogOptions = {
    title,
    properties: ['openDirectory', 'createDirectory']
  }
  const result = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths[0]) return null
  return result.filePaths[0]
}

export function listCandidateInterpreters(packageRoot: string | null): string[] {
  const regs = loadRegistered().map((i) => i.path)
  const discovered = listDiscoveredBases(packageRoot)
  return [...new Set([...regs, ...discovered])]
}

export function assertPackageRootLooksValid(packageRoot: string): boolean {
  try {
    return statSync(packageRoot).isDirectory() && existsSync(join(packageRoot, 'pyproject.toml'))
  } catch {
    return false
  }
}

export function defaultNewEnvLocation(packageRoot: string | null): string {
  if (packageRoot) return join(packageRoot, '.venv')
  return join(app.getPath('userData'), 'python-venv')
}

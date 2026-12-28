import { app } from 'electron'
import { existsSync, readdirSync, statSync } from 'fs'
import { join, dirname, resolve } from 'path'
import { is } from '@electron-toolkit/utils'

const WORKSPACE_MARKER = join('.hivelogic', 'workspace.json')

function looksLikeWorkspace(dir: string): boolean {
  return (
    existsSync(join(dir, WORKSPACE_MARKER)) ||
    existsSync(join(dir, 'indicators')) ||
    existsSync(join(dir, 'README.md'))
  )
}

/** Walk upward from start until we find `<root>/workspace` that looks like the bundled template. */
function findRepoWorkspace(start: string): string | null {
  let current = resolve(start)
  for (let i = 0; i < 8; i++) {
    const candidate = join(current, 'workspace')
    if (existsSync(candidate) && looksLikeWorkspace(candidate)) {
      return candidate
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return null
}

/**
 * Source tree used as the default workspace in dev/CI, and as the seed for
 * "create workspace" in all builds.
 */
export function resolveWorkspaceTemplatePath(): string | null {
  const fromEnv = process.env.HIVELOGIC_WORKSPACE?.trim()
  if (fromEnv) {
    const abs = resolve(fromEnv)
    if (existsSync(abs) && statSync(abs).isDirectory()) return abs
  }

  if (!app.isPackaged) {
    const fromMain = findRepoWorkspace(__dirname)
    if (fromMain) return fromMain

    const fromCwd = findRepoWorkspace(process.cwd())
    if (fromCwd) return fromCwd

    const fromAppPath = findRepoWorkspace(app.getAppPath())
    if (fromAppPath) return fromAppPath
  }

  // Packaged: electron-builder extraResources → resources/workspace-template
  const packaged = join(process.resourcesPath, 'workspace-template')
  if (existsSync(packaged) && looksLikeWorkspace(packaged)) {
    return packaged
  }

  return null
}

/**
 * Workspace to open automatically when there is no last-used path.
 * Dev / CI / explicit env only — release builds return null so Welcome stays.
 */
export function resolveDefaultWorkspacePath(): string | null {
  const fromEnv = process.env.HIVELOGIC_WORKSPACE?.trim()
  if (fromEnv) {
    const abs = resolve(fromEnv)
    if (existsSync(abs) && statSync(abs).isDirectory()) return abs
  }

  if (app.isPackaged || !is.dev) return null
  return resolveWorkspaceTemplatePath()
}

const SKIP_NAMES = new Set([
  '.git',
  '.venv',
  'venv',
  '__pycache__',
  'node_modules',
  '.cache',
  'courses',
  'local.json'
])

export function listSeedEntries(templateRoot: string): string[] {
  return readdirSync(templateRoot).filter((name) => !SKIP_NAMES.has(name))
}

/** Path helpers for workspace-relative config (renderer-safe, no Node `path`). */

export function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, '/')
}

/** Prefer the separator style of `root` (Windows abs paths use `\`). */
export function joinWorkspace(root: string, ...parts: string[]): string {
  const sep = /\\/.test(root) || /^[a-zA-Z]:/.test(root) ? '\\' : '/'
  const base = root.replace(/[\\/]+$/, '')
  const segs = parts
    .flatMap((p) => normalizeSlashes(p).split('/'))
    .filter((s) => s.length > 0 && s !== '.')
  return [base, ...segs].join(sep)
}

/**
 * Convert an absolute path to a workspace-relative POSIX path.
 * Returns null when outside the workspace root.
 */
export function toWorkspaceRelative(workspaceRoot: string, absPath: string): string | null {
  if (!workspaceRoot || !absPath) return null
  const root = normalizeSlashes(workspaceRoot).replace(/\/$/, '')
  const abs = normalizeSlashes(absPath)
  const rootL = root.toLowerCase()
  const absL = abs.toLowerCase()
  if (absL === rootL) return ''
  if (!absL.startsWith(rootL + '/')) {
    // Already relative (no drive / leading slash)
    if (!/^[a-zA-Z]:/.test(abs) && !abs.startsWith('/')) return abs.replace(/^\/+/, '')
    return null
  }
  return abs.slice(root.length + 1)
}

/** Resolve a relative (or already-absolute) path against the workspace root. */
export function fromWorkspaceRelative(workspaceRoot: string, relOrAbs: string): string {
  if (!relOrAbs) return ''
  const n = normalizeSlashes(relOrAbs)
  if (/^[a-zA-Z]:/.test(n) || n.startsWith('/')) {
    return /\\/.test(workspaceRoot) || /^[a-zA-Z]:/.test(workspaceRoot)
      ? n.replace(/\//g, '\\')
      : n
  }
  return joinWorkspace(workspaceRoot, n)
}

export function hiveLogicDir(workspaceRoot: string): string {
  return joinWorkspace(workspaceRoot, '.hivelogic')
}

export function localConfigPath(workspaceRoot: string): string {
  return joinWorkspace(workspaceRoot, '.hivelogic', 'local.json')
}

export function workspaceMarkerPath(workspaceRoot: string): string {
  return joinWorkspace(workspaceRoot, '.hivelogic', 'workspace.json')
}

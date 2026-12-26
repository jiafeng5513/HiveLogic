import type { DockLayout } from '../stores/dockLayout'
/**
 * W1: persist workbench / docks / tabs / chart layouts / enabled indicators
 * into `<workspace>/.hivelogic/local.json` (gitignored), replacing localStorage.
 */
import {
  fromWorkspaceRelative,
  localConfigPath,
  toWorkspaceRelative,
  workspaceMarkerPath
} from './workspacePaths'

export const LOCAL_CONFIG_VERSION = 1 as const

export type PersistedWorkbenchSlice = {
  mode?: 'watch' | 'code' | 'agent'
  ideUpperTab?: 'editor' | 'params' | 'agent'
  rightTab?: 'params' | 'agent'
  leftOpen?: boolean
  rightOpen?: boolean
  leftSize?: number
  rightSize?: number
  ideUpperSize?: number
  ideFileTreeOpen?: boolean
  ideFileTreeSize?: number
}

export type WorkspaceLocalFile = {
  version: typeof LOCAL_CONFIG_VERSION
  dock?: DockLayout
  workbench?: PersistedWorkbenchSlice
  leftDockTree?: unknown
  ideDockTree?: unknown
  expandedDockTree?: unknown
  problemsDock?: boolean
  tabs?: {
    tabs: unknown[]
    activeTabId?: string | null
  }
  chartLayouts?: unknown[]
  /** Workspace-relative indicator script paths. */
  enabledIndicators?: string[]
  scripts?: import('../stores/scriptSettings').ScriptSettings
  /** Chart watchlist: `{ symbol, market }` or legacy plain symbol strings. */
  watchlist?: unknown[]
  /** 宫格拖拽比例，键为 `hivelogic:grid-tracks:${tabId}:${layout}` */
  gridTracks?: Record<string, { cols: number[]; rows: number[] }>
}

type PayloadBuilder = () => WorkspaceLocalFile

let workspaceRoot: string | null = null
let buildPayload: PayloadBuilder | null = null
let suppress = 0
let timer: ReturnType<typeof setTimeout> | null = null
let pendingWrite: symbol | undefined
let writeChain: Promise<void> = Promise.resolve()

const FLUSH_MS = 280

export function isWorkspaceUiBound(): boolean {
  return !!workspaceRoot
}

export function getBoundWorkspaceRoot(): string | null {
  return workspaceRoot
}

export function withUiPersistSuppressed<T>(fn: () => T): T {
  suppress += 1
  try {
    return fn()
  } finally {
    suppress -= 1
  }
}

export function configureWorkspaceUiPersist(root: string, builder: PayloadBuilder): void {
  workspaceRoot = root
  buildPayload = builder
}

export function clearWorkspaceUiPersist(): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  pendingWrite = undefined
  workspaceRoot = null
  buildPayload = null
}

export function requestWorkspaceUiPersist(): void {
  if (!workspaceRoot || !buildPayload || suppress > 0) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void flushWorkspaceUiPersist()
  }, FLUSH_MS)
}

export async function flushWorkspaceUiPersist(): Promise<void> {
  if (!workspaceRoot || !buildPayload || suppress > 0) return
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  const root = workspaceRoot
  const payload = buildPayload()
  const ticket = Symbol()
  pendingWrite = ticket
  writeChain = writeChain
    .then(async () => {
      await ensureWorkspaceMarker(root)
      const path = localConfigPath(root)
      await window.api.writeTextFile(path, `${JSON.stringify(payload, null, 2)}\n`)
      if (pendingWrite === ticket) pendingWrite = undefined
    })
    .catch((err) => {
      console.error('[workspaceUiPersist] write failed', err)
    })
  await writeChain
}

// A trailing timer or an in-flight marker check can outlive the renderer.
export function savePendingLayoutOnExit(): void {
  if (!workspaceRoot || !buildPayload || (!timer && !pendingWrite)) return
  const json = JSON.stringify(buildPayload(), null, 2) + '\n'
  if (window.api.saveLayoutOnExit(workspaceRoot, json)) {
    if (timer) clearTimeout(timer)
    timer = null
    pendingWrite = undefined
  }
}

async function ensureWorkspaceMarker(root: string): Promise<void> {
  const marker = workspaceMarkerPath(root)
  try {
    await window.api.readTextFile(marker)
  } catch {
    const body = {
      templateId: 'hivelogic-default',
      templateVersion: 1,
      name: root.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'Workspace'
    }
    await window.api.writeTextFile(marker, `${JSON.stringify(body, null, 2)}\n`)
  }
}

export async function readWorkspaceLocalFile(root: string): Promise<WorkspaceLocalFile | null> {
  try {
    const raw = await window.api.readTextFile(localConfigPath(root))
    if (!raw?.trim()) return null
    const parsed = JSON.parse(raw) as WorkspaceLocalFile
    if (!parsed || typeof parsed !== 'object') return null
    return parsed
  } catch {
    return null
  }
}

/** One-shot migrate from legacy localStorage keys into a local.json payload. */
export function migrateFromLocalStorage(root: string): WorkspaceLocalFile | null {
  const out: WorkspaceLocalFile = { version: LOCAL_CONFIG_VERSION }
  let hit = false

  try {
    const wb = localStorage.getItem('hivelogic.workbenchLayout')
    if (wb) {
      out.workbench = JSON.parse(wb) as PersistedWorkbenchSlice
      hit = true
    }
  } catch {
    /* ignore */
  }

  try {
    const left = localStorage.getItem('hivelogic.leftDockTree')
    if (left) {
      out.leftDockTree = JSON.parse(left)
      hit = true
    }
  } catch {
    /* ignore */
  }

  try {
    const ide = localStorage.getItem('hivelogic.ideDockTree')
    if (ide) {
      out.ideDockTree = rewriteIdeDockPaths(JSON.parse(ide), root, 'toRel')
      hit = true
    }
  } catch {
    /* ignore */
  }

  try {
    const tabsRaw = localStorage.getItem(`hivelogic.tabs:${root}`)
    if (tabsRaw) {
      out.tabs = JSON.parse(tabsRaw) as WorkspaceLocalFile['tabs']
      hit = true
    }
  } catch {
    /* ignore */
  }

  try {
    const layoutsRaw = localStorage.getItem(`hivelogic.layouts:${root}`)
    if (layoutsRaw) {
      const parsed = JSON.parse(layoutsRaw)
      if (Array.isArray(parsed)) {
        out.chartLayouts = parsed
        hit = true
      }
    }
  } catch {
    /* ignore */
  }

  try {
    const en = localStorage.getItem('hivelogic.enabledIndicators')
    if (en) {
      const parsed = JSON.parse(en) as unknown
      if (Array.isArray(parsed)) {
        out.enabledIndicators = parsed
          .filter((p): p is string => typeof p === 'string' && !!p)
          .map((p) => toWorkspaceRelative(root, p) ?? p)
          .filter((p) => !!p)
        hit = true
      }
    }
  } catch {
    /* ignore */
  }

  return hit ? out : null
}

/** Drop legacy keys after a successful disk write so localStorage is no longer authoritative. */
export function clearMigratedLocalStorageKeys(root: string): void {
  localStorage.removeItem('hivelogic.workbenchLayout')
  localStorage.removeItem('hivelogic.leftDockTree')
  localStorage.removeItem('hivelogic.ideDockTree')
  localStorage.removeItem('hivelogic.enabledIndicators')
  localStorage.removeItem(`hivelogic.tabs:${root}`)
  localStorage.removeItem(`hivelogic.layouts:${root}`)
}

export function rewriteIdeDockPaths(
  raw: unknown,
  workspaceRoot: string,
  mode: 'toRel' | 'toAbs'
): unknown {
  if (!raw || typeof raw !== 'object') return raw
  const node = raw as Record<string, unknown>
  if (node.type === 'leaf' && Array.isArray(node.tabs)) {
    const tabs = node.tabs.map((tab) => {
      if (!tab || typeof tab !== 'object') return tab
      const t = tab as Record<string, unknown>
      if (t.kind !== 'editor' || typeof t.path !== 'string') return tab
      const nextPath =
        mode === 'toRel'
          ? (toWorkspaceRelative(workspaceRoot, t.path) ?? t.path)
          : fromWorkspaceRelative(workspaceRoot, t.path)
      const id =
        typeof nextPath === 'string' && nextPath.length > 0
          ? `file:${normalizeSlashesForId(nextPath)}`
          : 'file:'
      return { ...t, path: nextPath, id }
    })
    const activeIndex = node.tabs.findIndex(t => t?.id === node.activeTabId)
    return { ...node, tabs, activeTabId: tabs[activeIndex]?.id ?? node.activeTabId }
  }
  if (node.type === 'split' && Array.isArray(node.children)) {
    return {
      ...node,
      children: node.children.map((c) => rewriteIdeDockPaths(c, workspaceRoot, mode))
    }
  }
  return raw
}

function normalizeSlashesForId(p: string): string {
  return p.replace(/\\/g, '/')
}

export function enabledIndicatorsToAbsolute(root: string, rels: string[] | undefined): string[] {
  if (!Array.isArray(rels)) return []
  return rels
    .filter((p): p is string => typeof p === 'string' && !!p)
    .map((p) => fromWorkspaceRelative(root, p))
}

export function enabledIndicatorsToRelative(root: string, absPaths: string[]): string[] {
  return absPaths
    .map((p) => toWorkspaceRelative(root, p))
    .filter((p): p is string => typeof p === 'string' && p.length > 0)
}

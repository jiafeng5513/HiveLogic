import { focusMoved, documents, bottomLogs, editorExpanded, removeDocument, showLogs } from '../components/dock/placement'
import { initialZone } from './dockLayout'
import { reactive, readonly } from 'vue'
import { requestWorkspaceUiPersist } from '../utils/workspaceUiPersist'

/** Builtin panel kinds (unique across the dock tree). */
export type BuiltinDockKind = 'agent' | 'logs' | 'files' | 'problems'

export type DockTab =
  | { id: BuiltinDockKind; kind: BuiltinDockKind }
  | { id: string; kind: 'editor'; path: string }

export type DockLeaf = {
  type: 'leaf'
  id: string
  tabs: DockTab[]
  activeTabId: string | null
  fileTreeOpen: boolean
  fileTreeSize: number
}

export type DockSplit = {
  type: 'split'
  id: string
  /** horizontal = top/bottom rows; vertical = left/right columns */
  direction: 'horizontal' | 'vertical'
  sizes: number[]
  children: DockNode[]
}

export type DockNode = DockLeaf | DockSplit

export type DropPosition = 'center' | 'left' | 'right' | 'top' | 'bottom'

export type DockDragPayload = {
  leafId: string
  tabId: string
}

export const DOCK_ADDABLE: { id: BuiltinDockKind | 'editor'; label: string; disabled?: boolean }[] = [
  { id: 'editor', label: '文件' },
  { id: 'files', label: '文件树' },
  { id: 'agent', label: 'Agent' },
  { id: 'logs', label: '日志' },
  { id: 'problems', label: '问题' }
]

let seq = 0

function uid(prefix = 'd'): string {
  seq += 1
  return `${prefix}_${Date.now().toString(36)}_${seq}`
}

function fileTabId(path: string): string {
  return `file:${path.replace(/\\/g, '/')}`
}

function builtinTab(kind: BuiltinDockKind): DockTab {
  return { id: kind, kind }
}

function editorTab(path: string): DockTab {
  return { id: fileTabId(path), kind: 'editor', path }
}

/** Placeholder editor tab before a real file is chosen. */
export function emptyEditorTab(): DockTab {
  return { id: 'file:', kind: 'editor', path: '' }
}

export function isEmptyEditorTab(tab: DockTab): boolean {
  return tab.kind === 'editor' && !tab.path
}

export function dockTabLabel(tab: DockTab): string {
  if (tab.kind === 'editor') {
    if (!tab.path) return '文件'
    const n = tab.path.replace(/\\/g, '/')
    const i = n.lastIndexOf('/')
    return i >= 0 ? n.slice(i + 1) : n
  }
  if (tab.kind === 'files') return '文件树'
  if (tab.kind === 'agent') return 'Agent'
  if (tab.kind === 'problems') return '问题'
  return '日志'
}

function createLeaf(tabs: DockTab[], activeTabId?: string | null): DockLeaf {
  return {
    type: 'leaf',
    id: uid('leaf'),
    tabs: [...tabs],
    activeTabId: activeTabId ?? tabs[0]?.id ?? null,
    fileTreeOpen: false,
    fileTreeSize: 28
  }
}

export function createDefaultDockTree(): DockSplit {
  return {
    type: 'split',
    id: uid('split'),
    direction: 'horizontal',
    sizes: [58, 42],
    children: [createLeaf([builtinTab('agent')], 'agent'), createLeaf([builtinTab('logs'), builtinTab('problems')], 'logs')]
  }
}

/** Leaf that should host window chrome (top-right corner of the dock tree). */
export function topRightLeafId(node: DockNode): string {
  if (node.type === 'leaf') return node.id
  if (node.direction === 'horizontal') {
    // Top row → recurse into first child.
    return topRightLeafId(node.children[0])
  }
  // Vertical: rightmost column.
  return topRightLeafId(node.children[node.children.length - 1])
}

function cloneNode(node: DockNode): DockNode {
  if (node.type === 'leaf') {
    return {
      ...node,
      tabs: node.tabs.map((t) => ({ ...t })),
      id: node.id
    }
  }
  return {
    ...node,
    sizes: [...node.sizes],
    children: node.children.map(cloneNode)
  }
}

function findLeaf(node: DockNode, leafId: string): DockLeaf | null {
  if (node.type === 'leaf') return node.id === leafId ? node : null
  for (const child of node.children) {
    const hit = findLeaf(child, leafId)
    if (hit) return hit
  }
  return null
}

function findTabLocation(
  node: DockNode,
  tabId: string
): { leaf: DockLeaf; index: number } | null {
  if (node.type === 'leaf') {
    const index = node.tabs.findIndex((t) => t.id === tabId)
    if (index >= 0) return { leaf: node, index }
    return null
  }
  for (const child of node.children) {
    const hit = findTabLocation(child, tabId)
    if (hit) return hit
  }
  return null
}

function findParent(
  root: DockNode,
  childId: string
): { parent: DockSplit; index: number } | null {
  if (root.type === 'leaf') return null
  for (let i = 0; i < root.children.length; i++) {
    const child = root.children[i]
    if (child.id === childId) return { parent: root, index: i }
    const deeper = findParent(child, childId)
    if (deeper) return deeper
  }
  return null
}

function collectLeaves(node: DockNode, out: DockLeaf[] = []): DockLeaf[] {
  if (node.type === 'leaf') {
    out.push(node)
    return out
  }
  for (const child of node.children) collectLeaves(child, out)
  return out
}

function countTabs(node: DockNode): number {
  if (node.type === 'leaf') return node.tabs.length
  return node.children.reduce((n, c) => n + countTabs(c), 0)
}

function normalizeSizes(count: number, sizes?: number[]): number[] {
  if (!count) return []
  if (sizes && sizes.length === count) {
    const sum = sizes.reduce((a, b) => a + b, 0) || 1
    return sizes.map((s) => (s / sum) * 100)
  }
  const even = 100 / count
  return Array.from({ length: count }, () => even)
}

/** Remove empty leaves and collapse single-child splits. Returns null if empty. */
function prune(node: DockNode): DockNode | null {
  if (node.type === 'leaf') {
    return node.tabs.length ? node : null
  }
  const kids: DockNode[] = []
  const sizes: number[] = []
  for (let i = 0; i < node.children.length; i++) {
    const pruned = prune(node.children[i])
    if (pruned) {
      kids.push(pruned)
      sizes.push(node.sizes[i] ?? 100 / node.children.length)
    }
  }
  if (!kids.length) return null
  if (kids.length === 1) return kids[0]
  return {
    ...node,
    children: kids,
    sizes: normalizeSizes(kids.length, sizes)
  }
}

// Project the session layout without mutating the saved right-hand tree.
function rightTree(): DockNode | null {
  if (!state.tree) return null
  const tree = cloneNode(state.tree)
  if (editorExpanded.value) return tree
  for (const leaf of collectLeaves(tree)) {
    leaf.tabs = leaf.tabs.filter(tab => !documents.has(tab.id) && !(tab.id === 'logs' && bottomLogs.value))
    ensureActive(leaf)
  }
  return prune(tree)
}

function isDockTab(raw: unknown): raw is DockTab {
  if (!raw || typeof raw !== 'object') return false
  const t = raw as DockTab
  // Legacy 'params' tabs are dropped — params now live in the left dock.
  if (t.kind === 'agent' || t.kind === 'logs' || t.kind === 'files' || t.kind === 'problems') {
    return t.id === t.kind
  }
  if (t.kind === 'editor') {
    return typeof t.id === 'string' && typeof t.path === 'string'
  }
  return false
}

function hydrateNode(raw: unknown): DockNode | null {
  if (!raw || typeof raw !== 'object') return null
  const n = raw as DockNode
  if (n.type === 'leaf') {
    const tabs = Array.isArray(n.tabs) ? n.tabs.filter(isDockTab) : []
    if (!tabs.length) return null
    const active =
      typeof n.activeTabId === 'string' && tabs.some((t) => t.id === n.activeTabId)
        ? n.activeTabId
        : tabs[0].id
    return {
      type: 'leaf',
      id: typeof n.id === 'string' ? n.id : uid('leaf'),
      tabs,
      activeTabId: active,
      fileTreeOpen: !!n.fileTreeOpen,
      fileTreeSize:
        typeof n.fileTreeSize === 'number' && n.fileTreeSize > 0 ? n.fileTreeSize : 28
    }
  }
  if (n.type === 'split' && Array.isArray(n.children)) {
    const children = n.children.map(hydrateNode).filter((c): c is DockNode => !!c)
    if (!children.length) return null
    if (children.length === 1) return children[0]
    const direction = n.direction === 'vertical' ? 'vertical' : 'horizontal'
    return {
      type: 'split',
      id: typeof n.id === 'string' ? n.id : uid('split'),
      direction,
      sizes: normalizeSizes(children.length, Array.isArray(n.sizes) ? n.sizes : undefined),
      children
    }
  }
  return null
}

type IdeDockState = {
  tree: DockNode | null
}

const state = reactive<IdeDockState>({
  tree: createDefaultDockTree()
})

// The inactive tree stores geometry and tool placement. Only the active tree owns
// the list of open files. Reconcile by tab ID before switching or serializing.
let other: DockNode | null = null

function expandedDefault(): DockNode {
  return {
    type: 'split', id: uid('split'), direction: 'vertical', sizes: [18, 58, 24],
    children: [
      createLeaf([builtinTab('files')]),
      { type: 'split', id: uid('split'), direction: 'horizontal', sizes: [74, 26],
        children: [createLeaf([emptyEditorTab()]), createLeaf([builtinTab('logs'), builtinTab('problems')])] },
      createLeaf([builtinTab('agent')])
    ]
  }
}

function withOpenFiles(layout: DockNode | null, active?: string | null): DockNode | null {
  const paths = listOpenEditorPaths().filter(Boolean)
  const pending = new Map(paths.map(path => [fileTabId(path), editorTab(path)]))
  if (!layout) return paths.length ? createLeaf([...pending.values()], active) : null
  const tree = cloneNode(layout)
  const leaves = collectLeaves(tree)
  const target = leaves.find(l => l.tabs.some(t => t.kind === 'editor')) ?? leaves[0]
  for (const leaf of leaves) {
    const wasEditor = leaf.tabs.some(t => t.kind === 'editor')
    leaf.tabs = leaf.tabs.filter(tab => tab.kind !== 'editor' || pending.delete(tab.id))
    if (wasEditor && !paths.length && leaf === target) leaf.tabs.push(emptyEditorTab())
  }
  target.tabs.push(...pending.values())
  for (const leaf of leaves) {
    if (active && leaf.tabs.some(t => t.id === active)) leaf.activeTabId = active
    ensureActive(leaf)
  }
  return prune(tree)
}

function switchLayout(activePath: string | null) {
  const current = exportTree()
  const next = withOpenFiles(!editorExpanded.value && !other ? expandedDefault() : other,
    activePath ? fileTabId(activePath) : null)
  other = current
  editorExpanded.value = !editorExpanded.value
  setTree(next)
}

function resetLayout(activePath: string | null) {
  const base = editorExpanded.value ? expandedDefault() : createDefaultDockTree()
  if (!editorExpanded.value) {
    for (const id of documents.keys()) if (id.startsWith('file:')) removeDocument(id)
    bottomLogs.value = undefined
    showLogs.value = false
  }
  setTree(withOpenFiles(base, activePath ? fileTabId(activePath) : null))
}

function exportLayouts() {
  const current = exportTree()
  const inactive = other || editorExpanded.value ? withOpenFiles(other) : null
  return editorExpanded.value ? { normal: inactive, full: current } : { normal: current, full: inactive }
}

function restoreExpanded(raw?: unknown) {
  editorExpanded.value = false
  other = raw ? withOpenFiles(hydrateNode(raw)) : null
}

type TreeListener = () => void
const listeners = new Set<TreeListener>()

function notify(): void {
  requestWorkspaceUiPersist()
  for (const fn of listeners) fn()
}

// Validate before mounting editors so deleted paths never start an asynchronous read.
async function checkedTree(raw: unknown): Promise<DockNode | null> {
  const tree = hydrateNode(raw)
  if (!tree) return null
  const leaves = collectLeaves(tree)
  const paths = leaves.flatMap(leaf => leaf.tabs.flatMap(tab =>
    tab.kind === 'editor' && tab.path ? [tab.path] : []))
  const existing = new Set(paths.length ? await window.api.existingFiles(paths) : [])
  const seen = new Set<string>()
  for (const leaf of leaves) {
    leaf.tabs = leaf.tabs.filter(tab => {
      if (tab.kind === 'editor' && tab.path && !existing.has(tab.path)) return false
      if (seen.has(tab.id)) return false
      seen.add(tab.id)
      return true
    })
    ensureActive(leaf)
  }
  return prune(tree)
}

/** Replace tree from disk / migration (caller suppresses persist). */
function hydrateFromDisk(raw: unknown): void {
  restoreExpanded()
  const parsed = hydrateNode(raw)
  state.tree = raw === null ? null : parsed ?? createDefaultDockTree()
  for (const fn of listeners) fn()
}

function resetForWorkspace(): void {
  restoreExpanded()
  state.tree = createDefaultDockTree()
  for (const fn of listeners) fn()
}

// Upgrade both pre-16.6 layouts once, preserving the user's active tab.
function addProblemsToLayouts() {
  for (const tree of [state.tree, other]) {
    if (!tree || findTabLocation(tree, 'problems')) continue
    findTabLocation(tree, 'logs')?.leaf.tabs.push(builtinTab('problems'))
  }
}

function exportTree(): DockNode | null {
  return state.tree ? cloneNode(state.tree) : null
}

function setTree(next: DockNode | null): void {
  state.tree = next
  notify()
}

function replaceRoot(mutator: (root: DockNode) => DockNode | null): void {
  if (!state.tree) {
    const seeded = mutator(createDefaultDockTree())
    setTree(seeded ? prune(seeded) : null)
    return
  }
  const draft = cloneNode(state.tree)
  const result = mutator(draft)
  setTree(result ? prune(result) : null)
}

function ensureActive(leaf: DockLeaf): void {
  if (leaf.activeTabId && leaf.tabs.some((t) => t.id === leaf.activeTabId)) return
  leaf.activeTabId = leaf.tabs[0]?.id ?? null
}

export function isEmptyDock(): boolean {
  return !state.tree || countTabs(state.tree) === 0
}

function resetToDefault(): void {
  setTree(createDefaultDockTree())
}

function activateTab(leafId: string, tabId: string): void {
  replaceRoot((root) => {
    const leaf = findLeaf(root, leafId)
    if (!leaf || !leaf.tabs.some((t) => t.id === tabId)) return root
    leaf.activeTabId = tabId
    return root
  })
}

function closeTab(leafId: string, tabId: string): DockNode | null {
  replaceRoot((root) => {
    const leaf = findLeaf(root, leafId)
    if (!leaf) return root
    leaf.tabs = leaf.tabs.filter((t) => t.id !== tabId)
    if (editorExpanded.value && !leaf.tabs.length && tabId.startsWith('file:') && tabId !== 'file:') {
      leaf.tabs.push(emptyEditorTab())
    }
    ensureActive(leaf)
    return root
  })
  return state.tree
}

function removeTabEverywhere(root: DockNode, tabId: string): void {
  for (const leaf of collectLeaves(root)) {
    const before = leaf.tabs.length
    leaf.tabs = leaf.tabs.filter((t) => t.id !== tabId)
    if (leaf.tabs.length !== before) ensureActive(leaf)
  }
}

function addBuiltinToLeaf(leafId: string, kind: BuiltinDockKind): void {
  if (focusMoved(kind)) return
  replaceRoot((root) => {
    removeTabEverywhere(root, kind)
    const leaf = findLeaf(root, leafId)
    if (!leaf) return root
    leaf.tabs.push(builtinTab(kind))
    leaf.activeTabId = kind
    return prune(root)
  })
}

function openFileInLeaf(leafId: string, path: string, opts?: { fileTree?: boolean }): void {
  if (focusMoved(fileTabId(path))) return
  if (!path) return
  const tab = editorTab(path)
  replaceRoot((root) => {
    removeTabEverywhere(root, tab.id)
    let leaf = findLeaf(root, leafId)
    if (!leaf) {
      // Prefer an existing leaf that already hosts editor tabs.
      leaf =
        collectLeaves(root).find((l) => l.tabs.some((t) => t.kind === 'editor')) ??
        collectLeaves(root)[0] ??
        null
    }
    if (!leaf) {
      return createLeaf([tab], tab.id)
    }
    // Drop empty placeholder when a real file opens.
    leaf.tabs = leaf.tabs.filter((t) => !isEmptyEditorTab(t))
    leaf.tabs.push(tab)
    leaf.activeTabId = tab.id
    if (opts?.fileTree) leaf.fileTreeOpen = true
    return root
  })
}

/** Ensure this leaf shows an editor surface + optional file tree (Grok-style Open File). */
function openFileView(leafId: string, opts?: { fileTree?: boolean; path?: string | null }): void {
  const path = opts?.path || null
  if (path) {
    openFileInLeaf(leafId, path, { fileTree: opts?.fileTree ?? true })
    return
  }
  replaceRoot((root) => {
    const leaf = findLeaf(root, leafId)
    if (!leaf) return root
    const existing = leaf.tabs.find((t) => t.kind === 'editor' && t.path)
    if (existing) {
      leaf.activeTabId = existing.id
    } else {
      leaf.tabs = leaf.tabs.filter((t) => !isEmptyEditorTab(t))
      const empty = emptyEditorTab()
      leaf.tabs.push(empty)
      leaf.activeTabId = empty.id
    }
    leaf.fileTreeOpen = opts?.fileTree ?? true
    return root
  })
}

/** Open/focus a file tab in a sensible leaf; create default tree if empty. */
function openFileTab(path: string, opts?: { fileTree?: boolean }): void {
  if (focusMoved(fileTabId(path))) return
  if (!state.tree) {
    const leaf = createLeaf([editorTab(path)])
    if (opts?.fileTree) leaf.fileTreeOpen = true
    setTree({
      type: 'split',
      id: uid('split'),
      direction: 'horizontal',
      sizes: [58, 42],
      children: [leaf, createLeaf([builtinTab('logs'), builtinTab('problems')], 'logs')]
    })
    return
  }
  const existing = findTabLocation(state.tree, fileTabId(path))
  if (existing) {
    replaceRoot((root) => {
      const leaf = findLeaf(root, existing!.leaf.id)
      if (leaf) {
        leaf.activeTabId = fileTabId(path)
        if (opts?.fileTree) leaf.fileTreeOpen = true
      }
      return root
    })
    return
  }
  const target =
    collectLeaves(state.tree).find((l) => l.tabs.some((t) => t.kind === 'editor')) ??
    collectLeaves(state.tree)[0]
  if (target) openFileInLeaf(target.id, path, opts)
  else {
    const leaf = createLeaf([editorTab(path)])
    if (opts?.fileTree) leaf.fileTreeOpen = true
    setTree(leaf)
  }
}

function openBuiltin(kind: BuiltinDockKind): void {
  if (focusMoved(kind)) return
  if (!state.tree) {
    resetToDefault()
  }
  replaceRoot((root) => {
    const loc = findTabLocation(root, kind)
    if (loc) {
      loc.leaf.activeTabId = kind
      return root
    }
    if (!collectLeaves(root).length) {
      return createLeaf([builtinTab(kind)], kind)
    }
    removeTabEverywhere(root, kind)
    const target = (kind === 'problems' && findTabLocation(root, 'logs')?.leaf) || collectLeaves(root)[0]
    target.tabs.push(builtinTab(kind))
    target.activeTabId = kind
    return root
  })
}

function reorderTab(leafId: string, fromIndex: number, toIndex: number): void {
  replaceRoot((root) => {
    const leaf = findLeaf(root, leafId)
    if (!leaf) return root
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= leaf.tabs.length ||
      toIndex >= leaf.tabs.length ||
      fromIndex === toIndex
    ) {
      return root
    }
    const [tab] = leaf.tabs.splice(fromIndex, 1)
    leaf.tabs.splice(toIndex, 0, tab)
    return root
  })
}

function dropTab(
  payload: DockDragPayload,
  targetLeafId: string,
  position: DropPosition,
  beforeTabId?: string | null
): void {
  replaceRoot((root) => {
    const source = findLeaf(root, payload.leafId)
    if (!source) return root
    const tabIndex = source.tabs.findIndex((t) => t.id === payload.tabId)
    if (tabIndex < 0) return root
    const [tab] = source.tabs.splice(tabIndex, 1)
    ensureActive(source)

    const target = findLeaf(root, targetLeafId)
    if (!target) return root

    // Same leaf + center → reorder
    if (position === 'center' && source.id === target.id) {
      let insertAt = source.tabs.length
      if (beforeTabId && beforeTabId !== tab.id) {
        const i = source.tabs.findIndex((t) => t.id === beforeTabId)
        if (i >= 0) insertAt = i
      } else if (!beforeTabId) {
        insertAt = Math.min(tabIndex, source.tabs.length)
      }
      source.tabs.splice(insertAt, 0, tab)
      source.activeTabId = tab.id
      return root
    }

    if (position === 'center') {
      target.tabs = target.tabs.filter((t) => t.id !== tab.id)
      let insertAt = target.tabs.length
      if (beforeTabId) {
        const i = target.tabs.findIndex((t) => t.id === beforeTabId)
        if (i >= 0) insertAt = i
      }
      target.tabs.splice(insertAt, 0, tab)
      target.activeTabId = tab.id
      return root
    }

    // Edge drop → split target leaf
    const newLeaf = createLeaf([tab], tab.id)
    const parentInfo = findParent(root, target.id)
    const splitDir: 'horizontal' | 'vertical' =
      position === 'left' || position === 'right' ? 'vertical' : 'horizontal'
    const targetFirst = position === 'right' || position === 'bottom'

    const splitNode: DockSplit = {
      type: 'split',
      id: uid('split'),
      direction: splitDir,
      sizes: [50, 50],
      children: targetFirst ? [target, newLeaf] : [newLeaf, target]
    }

    if (!parentInfo) return splitNode
    parentInfo.parent.children[parentInfo.index] = splitNode
    return root
  })
}

function setSplitSizes(splitId: string, sizes: number[]): void {
  replaceRoot((root) => {
    const walk = (node: DockNode): void => {
      if (node.type === 'split') {
        if (node.id === splitId) {
          node.sizes = normalizeSizes(node.children.length, sizes)
          return
        }
        for (const child of node.children) walk(child)
      }
    }
    walk(root)
    return root
  })
}

function setLeafFileTree(leafId: string, open: boolean, size?: number): void {
  replaceRoot((root) => {
    const leaf = findLeaf(root, leafId)
    if (!leaf) return root
    leaf.fileTreeOpen = open
    if (size != null) leaf.fileTreeSize = size
    return root
  })
}

function toggleLeafFileTree(leafId: string): void {
  replaceRoot((root) => {
    const leaf = findLeaf(root, leafId)
    if (!leaf) return root
    leaf.fileTreeOpen = !leaf.fileTreeOpen
    return root
  })
}

function getActiveEditorPath(): string | null {
  if (!state.tree) return null
  for (const leaf of collectLeaves(state.tree)) {
    const tab = leaf.tabs.find((t) => t.id === leaf.activeTabId)
    if (tab?.kind === 'editor') return tab.path
  }
  // fallback: any selected editor in focused sense — first active editor tab across leaves
  return null
}

function listOpenEditorPaths(): string[] {
  if (!state.tree) return []
  const paths: string[] = []
  for (const leaf of collectLeaves(state.tree)) {
    for (const tab of leaf.tabs) {
      if (tab.kind === 'editor') paths.push(tab.path)
    }
  }
  return paths
}

function focusLeafWithTab(tabId: string): boolean {
  if (!state.tree) return false
  const loc = findTabLocation(state.tree, tabId)
  if (!loc) return false
  replaceRoot((root) => {
    const leaf = findLeaf(root, loc!.leaf.id)
    if (leaf) leaf.activeTabId = tabId
    return root
  })
  return true
}

function onChange(fn: TreeListener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function opensOnRight(id: string): boolean {
  if (editorExpanded.value) return false
  if (documents.has(id) || (id === 'logs' && bottomLogs.value)) return false
  if (state.tree && findTabLocation(state.tree, id)) return true
  return initialZone(id === 'logs' ? 'logs' : 'editor') === 'right'
}

export const ideDockStore = {
  switchLayout, resetLayout, exportLayouts, restoreExpanded, addProblemsToLayouts,
  moveEditor(oldPath: string, path: string) {
    function rename(root: DockNode) {
      const from = fileTabId(oldPath)
      for (const leaf of collectLeaves(root)) {
        const index = leaf.tabs.findIndex(tab => tab.id === from)
        if (index < 0) continue
        leaf.tabs[index] = editorTab(path)
        if (leaf.activeTabId === from) leaf.activeTabId = fileTabId(path)
      }
      return root
    }
    if (other) rename(other)
    replaceRoot(rename)
  },
  opensOnRight,
  state: readonly(state),
  isEmpty: isEmptyDock,
  resetToDefault,
  activateTab,
  closeTab,
  addBuiltinToLeaf,
  openFileTab,
  openFileInLeaf,
  openFileView,
  openBuiltin,
  reorderTab,
  dropTab,
  setSplitSizes,
  setLeafFileTree,
  toggleLeafFileTree,
  getActiveEditorPath,
  listOpenEditorPaths,
  focusLeafWithTab,
  findLeaf: (leafId: string) => (state.tree ? findLeaf(state.tree, leafId) : null),
  collectLeaves: () => (state.tree ? collectLeaves(state.tree) : []),
  onChange,
  fileTabId,
  dockTabLabel,
  createDefaultDockTree,
  topRightLeafId,
  checkedTree,
  hydrateFromDisk,
  resetForWorkspace,
  exportTree,
  rightTree
}

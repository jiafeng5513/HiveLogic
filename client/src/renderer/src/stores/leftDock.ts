import { reactive, readonly } from 'vue'
import { requestWorkspaceUiPersist } from '../utils/workspaceUiPersist'

/** Builtin panel kinds for the left dock (unique across the tree). */
export type LeftDockKind = 'indicators' | 'strategies' | 'watchlist' | 'params' | 'backtest'

export type LeftDockTab = { id: LeftDockKind; kind: LeftDockKind }

export type LeftDockLeaf = {
  type: 'leaf'
  id: string
  tabs: LeftDockTab[]
  activeTabId: string | null
}

export type LeftDockSplit = {
  type: 'split'
  id: string
  /** horizontal = top/bottom rows; vertical = left/right columns */
  direction: 'horizontal' | 'vertical'
  sizes: number[]
  children: LeftDockNode[]
}

export type LeftDockNode = LeftDockLeaf | LeftDockSplit

export type LeftDropPosition = 'center' | 'left' | 'right' | 'top' | 'bottom'

export type LeftDockDragPayload = {
  leafId: string
  tabId: string
}

export const LEFT_DOCK_ADDABLE: { id: LeftDockKind; label: string }[] = [
  { id: 'indicators', label: '指标' },
  { id: 'strategies', label: '策略' },
  { id: 'backtest', label: '回测配置' },
  { id: 'watchlist', label: '自选' },
  { id: 'params', label: '参数' }
]

let seq = 0

function uid(prefix = 'ld'): string {
  seq += 1
  return `${prefix}_${Date.now().toString(36)}_${seq}`
}

function builtinTab(kind: LeftDockKind): LeftDockTab {
  return { id: kind, kind }
}

export function leftDockTabLabel(tab: LeftDockTab): string {
  const hit = LEFT_DOCK_ADDABLE.find((x) => x.id === tab.kind)
  return hit?.label ?? tab.kind
}

function createLeaf(tabs: LeftDockTab[], activeTabId?: string | null): LeftDockLeaf {
  return {
    type: 'leaf',
    id: uid('leaf'),
    tabs: [...tabs],
    activeTabId: activeTabId ?? tabs[0]?.id ?? null
  }
}

export function createDefaultLeftDockTree(): LeftDockSplit {
  return {
    type: 'split',
    id: uid('split'),
    direction: 'horizontal',
    sizes: [62, 38],
    children: [
      createLeaf([builtinTab('indicators')], 'indicators'),
      createLeaf([builtinTab('watchlist')], 'watchlist')
    ]
  }
}

function cloneNode(node: LeftDockNode): LeftDockNode {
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

function findLeaf(node: LeftDockNode, leafId: string): LeftDockLeaf | null {
  if (node.type === 'leaf') return node.id === leafId ? node : null
  for (const child of node.children) {
    const hit = findLeaf(child, leafId)
    if (hit) return hit
  }
  return null
}

function findTabLocation(
  node: LeftDockNode,
  tabId: string
): { leaf: LeftDockLeaf; index: number } | null {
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
  root: LeftDockNode,
  childId: string
): { parent: LeftDockSplit; index: number } | null {
  if (root.type === 'leaf') return null
  for (let i = 0; i < root.children.length; i++) {
    const child = root.children[i]
    if (child.id === childId) return { parent: root, index: i }
    const deeper = findParent(child, childId)
    if (deeper) return deeper
  }
  return null
}

function collectLeaves(node: LeftDockNode, out: LeftDockLeaf[] = []): LeftDockLeaf[] {
  if (node.type === 'leaf') {
    out.push(node)
    return out
  }
  for (const child of node.children) collectLeaves(child, out)
  return out
}

function countTabs(node: LeftDockNode): number {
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
function prune(node: LeftDockNode): LeftDockNode | null {
  if (node.type === 'leaf') {
    return node.tabs.length ? node : null
  }
  const kids: LeftDockNode[] = []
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

function isLeftDockTab(raw: unknown): raw is LeftDockTab {
  if (!raw || typeof raw !== 'object') return false
  const t = raw as LeftDockTab
  return (
    (t.kind === 'indicators' ||
      t.kind === 'strategies' ||
      t.kind === 'backtest' ||
      t.kind === 'watchlist' ||
      t.kind === 'params') &&
    t.id === t.kind
  )
}

function hydrateNode(raw: unknown): LeftDockNode | null {
  if (!raw || typeof raw !== 'object') return null
  const n = raw as LeftDockNode
  if (n.type === 'leaf') {
    const tabs = Array.isArray(n.tabs) ? n.tabs.filter(isLeftDockTab) : []
    if (!tabs.length) return null
    const active =
      typeof n.activeTabId === 'string' && tabs.some((t) => t.id === n.activeTabId)
        ? n.activeTabId
        : tabs[0].id
    return {
      type: 'leaf',
      id: typeof n.id === 'string' ? n.id : uid('leaf'),
      tabs,
      activeTabId: active
    }
  }
  if (n.type === 'split' && Array.isArray(n.children)) {
    const children = n.children.map(hydrateNode).filter((c): c is LeftDockNode => !!c)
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

type LeftDockState = {
  tree: LeftDockNode | null
}

const state = reactive<LeftDockState>({
  tree: createDefaultLeftDockTree()
})

type TreeListener = () => void
const listeners = new Set<TreeListener>()

function notify(): void {
  requestWorkspaceUiPersist()
  for (const fn of listeners) fn()
}

function hydrateFromDisk(raw: unknown): void {
  const parsed = hydrateNode(raw)
  state.tree = parsed ?? createDefaultLeftDockTree()
  for (const fn of listeners) fn()
}

function resetForWorkspace(): void {
  state.tree = createDefaultLeftDockTree()
  for (const fn of listeners) fn()
}

function exportTree(): LeftDockNode | null {
  return state.tree ? cloneNode(state.tree) : null
}

function setTree(next: LeftDockNode | null): void {
  state.tree = next
  notify()
}

function replaceRoot(mutator: (root: LeftDockNode) => LeftDockNode | null): void {
  if (!state.tree) {
    const seeded = mutator(createDefaultLeftDockTree())
    setTree(seeded ? prune(seeded) : null)
    return
  }
  const draft = cloneNode(state.tree)
  const result = mutator(draft)
  setTree(result ? prune(result) : null)
}

function ensureActive(leaf: LeftDockLeaf): void {
  if (leaf.activeTabId && leaf.tabs.some((t) => t.id === leaf.activeTabId)) return
  leaf.activeTabId = leaf.tabs[0]?.id ?? null
}

export function isEmptyLeftDock(): boolean {
  return !state.tree || countTabs(state.tree) === 0
}

function resetToDefault(): void {
  setTree(createDefaultLeftDockTree())
}

function activateTab(leafId: string, tabId: string): void {
  replaceRoot((root) => {
    const leaf = findLeaf(root, leafId)
    if (!leaf || !leaf.tabs.some((t) => t.id === tabId)) return root
    leaf.activeTabId = tabId
    return root
  })
}

function closeTab(leafId: string, tabId: string): LeftDockNode | null {
  replaceRoot((root) => {
    const leaf = findLeaf(root, leafId)
    if (!leaf) return root
    leaf.tabs = leaf.tabs.filter((t) => t.id !== tabId)
    ensureActive(leaf)
    return root
  })
  return state.tree
}

function removeTabEverywhere(root: LeftDockNode, tabId: string): void {
  for (const leaf of collectLeaves(root)) {
    const before = leaf.tabs.length
    leaf.tabs = leaf.tabs.filter((t) => t.id !== tabId)
    if (leaf.tabs.length !== before) ensureActive(leaf)
  }
}

function addBuiltinToLeaf(leafId: string, kind: LeftDockKind): void {
  replaceRoot((root) => {
    removeTabEverywhere(root, kind)
    const leaf = findLeaf(root, leafId)
    if (!leaf) return root
    leaf.tabs.push(builtinTab(kind))
    leaf.activeTabId = kind
    return prune(root)
  })
}

function openBuiltin(kind: LeftDockKind): void {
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
    const target = collectLeaves(root)[0]
    target.tabs.push(builtinTab(kind))
    target.activeTabId = kind
    return root
  })
}

function hasBuiltin(kind: LeftDockKind): boolean {
  if (!state.tree) return false
  return !!findTabLocation(state.tree, kind)
}

function closeBuiltin(kind: LeftDockKind): LeftDockNode | null {
  replaceRoot((root) => {
    removeTabEverywhere(root, kind)
    return root
  })
  return state.tree
}

function dropTab(
  payload: LeftDockDragPayload,
  targetLeafId: string,
  position: LeftDropPosition,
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

    const newLeaf = createLeaf([tab], tab.id)
    const parentInfo = findParent(root, target.id)
    const splitDir: 'horizontal' | 'vertical' =
      position === 'left' || position === 'right' ? 'vertical' : 'horizontal'
    const targetFirst = position === 'right' || position === 'bottom'

    const splitNode: LeftDockSplit = {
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
    const walk = (node: LeftDockNode): void => {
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

function onChange(fn: TreeListener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export const leftDockStore = {
  state: readonly(state),
  isEmpty: isEmptyLeftDock,
  resetToDefault,
  activateTab,
  closeTab,
  addBuiltinToLeaf,
  openBuiltin,
  hasBuiltin,
  closeBuiltin,
  dropTab,
  setSplitSizes,
  findLeaf: (leafId: string) => (state.tree ? findLeaf(state.tree, leafId) : null),
  collectLeaves: () => (state.tree ? collectLeaves(state.tree) : []),
  onChange,
  leftDockTabLabel,
  createDefaultLeftDockTree,
  hydrateFromDisk,
  resetForWorkspace,
  exportTree
}

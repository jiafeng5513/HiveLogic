import { nextTick, ref, shallowRef } from 'vue'
import type { editor } from 'monaco-editor'
import { ideDockStore as dock } from './ideDock'
import { initialZone } from './dockLayout'
import { editorExpanded, documents, editors, previews, removeDocument, openingZones } from '../components/dock/placement'
import { modified, previewTabs } from './editorDocuments'

export type Location = {
  path: string
  group?: string
  main?: boolean
  markdownPreview?: boolean
  view?: editor.ICodeEditorViewState | null
  line?: number
  column?: number
  length?: number
}
export const pendingLocation = shallowRef<Location>()
export const codeHits = ref<import('../utils/editorSearch').Hit[]>([])
export const picker = shallowRef<'files' | 'text' | 'symbols' | 'references' | 'definitions'>()
const back = shallowRef<Location[]>([])
const forward = shallowRef<Location[]>([])
const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
export const navigationKeys = mac ? ['Ctrl+−', 'Ctrl+Shift+−'] : ['Alt+←', 'Alt+→']
export const history = { back, forward }

function groupFor(path: string) {
  return dock.collectLeaves().find(leaf => leaf.tabs.some(tab => tab.id === dock.fileTabId(path)))
}

function snapshot(path: string | null): Location | undefined {
  if (!path) return
  const group = groupFor(path)
  if (!group) return
  const id = dock.fileTabId(path)
  return {
    path, group: group.id, main: !editorExpanded.value && documents.has(id), view: editors.get(id)?.snapshot(),
    markdownPreview: previews.get(id) ?? /\.md$/i.test(path)
  }
}

function push(stack: typeof back, item: Location) {
  stack.value = [...stack.value.slice(-99), item]
}

export function recordDeparture(path: string | null) {
  const item = snapshot(path)
  if (!item) return
  push(back, item)
  forward.value = []
}

export function travel(path: string | null, direction: keyof typeof history) {
  const stack = history[direction]
  const destination = stack.value.at(-1)
  if (!destination) return
  stack.value = stack.value.slice(0, -1)
  const item = snapshot(path)
  if (item) push(direction === 'back' ? forward : back, item)
  return destination
}

export function resetNavigation() {
  back.value = []
  forward.value = []
  previewTabs.clear()
  openingZones.clear()
  codeHits.value = []
  picker.value = undefined
  pendingLocation.value = undefined
}

export function relocateHistory(under: (path: string) => boolean, source: string, target: string) {
  for (const stack of [back, forward]) {
    stack.value = stack.value.flatMap(item => !under(item.path) ? [item] :
      target ? [{ ...item, path: target + item.path.slice(source.length) }] : [])
  }
}

// Always activate an existing tab in place. Only a new file consumes a preview slot.
export function openLocation(destination: Location, current: string | null) {
  const { path, line, view } = destination
  const id = dock.fileTabId(path)
  const existing = groupFor(path)
  const group = (destination.group && dock.findLeaf(destination.group)) ||
    (current && groupFor(current)) || dock.collectLeaves().find(l => l.tabs.some(t => t.kind === 'editor')) ||
    dock.collectLeaves()[0]
  const main = editorExpanded.value ? false : existing ? documents.has(id) : destination.main ??
    (current && groupFor(current) ? documents.has(dock.fileTabId(current)) : initialZone('editor') === 'main')
  if (line || view) previews.set(id, destination.markdownPreview ?? false)
  pendingLocation.value = destination
  let replaced: string | undefined
  if (existing) dock.openFileTab(path)
  else {
    const slot = dock.collectLeaves().flatMap(leaf => leaf.tabs.map(tab => ({ leaf, tab })))
      .find(({ leaf, tab }) => tab.kind === 'editor' && previewTabs.has(tab.id) && !modified(tab.path)
        && (main ? documents.has(tab.id) : (editorExpanded.value || !documents.has(tab.id)) && leaf.id === group?.id))
    previewTabs.add(id)
    openingZones.set(id, main ? 'main' : 'right')
    if (group) dock.openFileInLeaf(group.id, path)
    else dock.openFileTab(path)
    if (slot && slot.tab.kind === 'editor') {
      replaced = slot.tab.path
      previewTabs.delete(slot.tab.id)
      removeDocument(slot.tab.id)
      dock.closeTab(slot.leaf.id, slot.tab.id)
    }
    void nextTick(() => openingZones.delete(id))
  }
  return { main, replaced }
}

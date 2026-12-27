import { nextTick, ref, shallowReactive, shallowRef, type Directive } from 'vue'

// Live view handles stay in memory. Only reconstructable file and log locations are serialized.
export type Zone = 'main' | 'bottom' | 'right'
export interface DocumentView {
  id: string
  title: string
  home: 'bottom' | 'right'
  restore: () => void
  close: () => void
  focus?: () => void
}
export const editorExpanded = ref(false)
export const changingLayout = ref(false)
export const documents = shallowReactive(new Map<string, DocumentView>())
export const activeDocument = ref('')
export const bottomLogs = shallowRef<DocumentView>()
export const showLogs = ref(false)
export function activateDocument(id: string) {
  activeDocument.value = id
  documents.get(id)?.focus?.()
  void nextTick(() => {
    window.dispatchEvent(new window.Event('resize'))
    if (id && activeDocument.value === id) {
      document.querySelector<HTMLElement>('.main-surface:not([hidden])')?.focus()
      void nextTick(() => editors.get(id)?.focus())
    }
  })
}
export function removeDocument(id: string) {
  documents.delete(id)
  if (activeDocument.value === id) activateDocument('')
}
export function focusMoved(id: string) {
  if (editorExpanded.value) return false
  if (documents.has(id)) activateDocument(id)
  else if (id === 'logs' && bottomLogs.value) bottomLogs.value.focus?.()
  else return false
  return true
}

export const targets = shallowReactive(new Map<string, HTMLElement>())
// Old and new outlets can coexist for one patch. Only detach our own outlet.
export const vOutlet: Directive<HTMLElement, string> = {
  mounted(el, { value }) { targets.set(value, el) },
  updated(el, { value, oldValue }) {
    if (oldValue && oldValue !== value && targets.get(oldValue) === el) targets.delete(oldValue)
    targets.set(value, el)
  },
  beforeUnmount(el, { value }) {
    editors.get(value)?.remember()
    if (targets.get(value) === el) targets.delete(value)
  }
}
export interface EditorHandle {
  snapshot(): import('monaco-editor').editor.ICodeEditorViewState | null
  remember(): void
  layout(): void
  focus(): void
  triggerFind(): void
  canClose(): boolean
}
export const editors = new Map<string, EditorHandle>()
export const openingZones = new Map<string, 'main' | 'right'>()
export const movedFiles = new Map<string, string>()
export const previews = shallowReactive(new Map<string, boolean>())

type Transfer = { to: Zone; move: () => void }
export const transfer = shallowRef<Transfer>()
export function endTransfer() {
  transfer.value = undefined
  document.removeEventListener('dragend', endTransfer, true)
  document.removeEventListener('drop', endTransfer)
  document.removeEventListener('dragstart', endTransfer, true)
}
export function startTransfer(event: DragEvent, to: Zone, move: () => void) {
  if (!event.dataTransfer) return
  transfer.value = { to, move }
  event.dataTransfer.setData('application/x-hivelogic-view', to)
  event.dataTransfer.effectAllowed = 'move'
  document.addEventListener('dragend', endTransfer, true)
  document.addEventListener('drop', endTransfer)
  // Native Windows drags can blur the source before the destination receives drop.
  document.addEventListener('dragstart', endTransfer, true)
}
export function dropAt(zone: Zone) {
  const action = transfer.value
  endTransfer()
  if (action?.to === zone) action.move()
}
export function resetPlacement() {
  endTransfer()
  documents.clear()
  activeDocument.value = ''
  bottomLogs.value = undefined
  showLogs.value = false
  previews.clear()
}

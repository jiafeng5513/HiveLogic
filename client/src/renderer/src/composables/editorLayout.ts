import { nextTick } from 'vue'
import { ideDockStore } from '../stores/ideDock'
import { workspaceStore } from '../stores/workspace'
import { previewTabs } from '../stores/editorDocuments'
import {
  activateDocument, activeDocument, targets, changingLayout, documents, editorExpanded, editors, endTransfer
} from '../components/dock/placement'

export async function changeEditorLayout(reset = false) {
  if (changingLayout.value) return
  changingLayout.value = true
  try {
    endTransfer()
    const path = workspaceStore.state.activeEditorPath
    const id = path && ideDockStore.fileTabId(path)
    const current = path && ideDockStore.listOpenEditorPaths().includes(path) ? path : null
    // Different groups may merge. Keep all their temporary documents as regular tabs.
    previewTabs.clear()
    if (reset) ideDockStore.resetLayout(current)
    else ideDockStore.switchLayout(current)
    await nextTick()
    if (current && id) {
      if (!editorExpanded.value && documents.has(id) && activeDocument.value.startsWith('file:')) {
        activateDocument(id)
      }
      await nextTick()
      editors.get(id)?.layout()
      if (targets.has(id)) editors.get(id)?.focus()
    }
    window.dispatchEvent(new Event('resize'))
  } finally {
    changingLayout.value = false
  }
}

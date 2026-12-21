import { nextTick } from 'vue'
import { dockTabLabel, ideDockStore, type DockTab } from '../../stores/ideDock'
import { layoutStore } from '../../stores/layout'
import { workspaceStore } from '../../stores/workspace'
import { requestWorkspaceUiPersist } from '../../utils/workspaceUiPersist'
import { dockLayout, recordMove } from '../../stores/dockLayout'
import { documents, activateDocument, removeDocument, bottomLogs, showLogs, editors, type DocumentView } from './placement'

export function moveOut(tab: DockTab, reason: 'move' | 'open' | 'restore' = 'move') {
  if (tab.kind === 'agent' || (tab.kind === 'editor' && !tab.path)) return
  const id = tab.id
  function release() {
    if (id === 'logs') {
      bottomLogs.value = undefined
      showLogs.value = false
    } else removeDocument(id)
  }
  const view: DocumentView = {
    id, title: dockTabLabel(tab), home: 'right',
    restore() {
      release()
      recordMove(tab.kind === 'logs' ? 'logs' : 'editor', 'right')
      ideDockStore.focusLeafWithTab(id)
      layoutStore.ensureRightOpen()
      void nextTick(() => nextTick(() => editors.get(id)?.focus()))
    },
    close() {
      if (editors.get(id)?.canClose() === false) return
      release()
      const leaf = ideDockStore.collectLeaves().find(l => l.tabs.some(t => t.id === id))
      if (leaf) ideDockStore.closeTab(leaf.id, id)
      if (tab.kind === 'editor') workspaceStore.forgetEditorTab(tab.path)
    },
    focus() {
      if (tab.kind === 'editor') workspaceStore.syncActiveEditor(tab.path)
      else {
        showLogs.value = true
        dockLayout.collapsed = false
        requestWorkspaceUiPersist()
      }
    }
  }
  if (tab.kind === 'logs') {
    if (reason !== 'restore') dockLayout.collapsed = false
    bottomLogs.value = view
    showLogs.value = true
  } else {
    documents.set(id, view)
    if (reason !== 'restore') activateDocument(id)
  }
  if (reason === 'move') {
    if (tab.kind === 'logs') recordMove('logs', 'bottom')
    else recordMove('editor', 'main')
  }
}

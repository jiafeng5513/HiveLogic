<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, shallowReactive, watch } from 'vue'
import { ideDockStore } from '../../stores/ideDock'
import { workspaceStore } from '../../stores/workspace'
import { initialZone, restoredLayout } from '../../stores/dockLayout'
import { toWorkspaceRelative } from '../../utils/workspacePaths'
import { moveOut } from './idePlacement'
import { changingLayout, editorExpanded, activeDocument, documents, openingZones, movedFiles, activateDocument, bottomLogs, editors, previews, removeDocument, targets, type EditorHandle } from './placement'
import CodeEditor from '../CodeEditor.vue'
import AgentPanel from '../AgentPanel.vue'
import LogsPane from '../LogsPane.vue'

// Lazy, single owner per open file. Parking keeps a hidden editor's document, selection and undo stack.
const parking = document.createElement('div')
const identities = new Map<string, number>()
let sequence = 0
const mounted = shallowReactive(new Set<string>())
const open = computed(() => ideDockStore.collectLeaves().flatMap(leaf => leaf.tabs)
  .filter(tab => tab.kind === 'logs' || (tab.kind === 'editor' && tab.path)))
// During hydration restore only saved placements. Preferences apply to newly opened tabs.
watch([open, restoredLayout], ([tabs, saved], previous) => {
  const [before, prior] = previous
  if (saved && saved !== prior) {
    const root = workspaceStore.workspacePath.value
    const files = new Map(tabs.flatMap(tab => tab.kind === 'editor'
      ? [[toWorkspaceRelative(root, tab.path), tab] as const] : []))
    for (const path of saved.mainFiles) {
      const tab = files.get(path)
      if (tab) moveOut(tab, 'restore')
    }
    const logs = tabs.find(tab => tab.kind === 'logs')
    if (logs && saved.logs === 'bottom') moveOut(logs, 'restore')
    const active = saved.activeFile && files.get(saved.activeFile)
    if (active) activateDocument(active.id)
    return
  }
  if (!before || editorExpanded.value || changingLayout.value) return
  for (const tab of tabs) {
    if (before.some(old => old.id === tab.id) || movedFiles.has(tab.id)) continue
    if ((tab.kind === 'editor' || tab.kind === 'logs') && (openingZones.get(tab.id) ?? initialZone(tab.kind)) !== 'right') moveOut(tab, 'open')
  }
}, { immediate: true, flush: 'post' })

// Transfer the central placement before the right dock can render a temporary pane.
watch(open, tabs => {
  for (const tab of tabs) {
    const old = movedFiles.get(tab.id)
    if (!old || !documents.has(old)) continue
    moveOut(tab, 'restore')
    if (activeDocument.value === old) activeDocument.value = tab.id
    removeDocument(old)
  }
}, { flush: 'sync' })
watch([open, () => [...targets.keys()]], () => {
  for (const tab of open.value) {
    const old = movedFiles.get(tab.id)
    if (old) {
      if (mounted.has(old)) mounted.add(tab.id)
      if (previews.has(old)) previews.set(tab.id, previews.get(old)!)
      if (identities.has(old)) identities.set(tab.id, identities.get(old)!)
      editors.delete(old)
      void nextTick(() => movedFiles.delete(tab.id))
    }
    if (!identities.has(tab.id)) identities.set(tab.id, ++sequence)
  }
  for (const id of mounted) {
    if (open.value.some(tab => tab.id === id)) continue
    identities.delete(id)
    mounted.delete(id)
    previews.delete(id)
    removeDocument(id)
    if (id === 'logs' && !editorExpanded.value) bottomLogs.value = undefined
  }
  for (const tab of open.value) if (tab.kind === 'editor' && targets.has(tab.id)) mounted.add(tab.id)
}, { immediate: true })
const surfaces = computed(() => open.value.filter(tab => mounted.has(tab.id)))
function register(id: string, instance: unknown) {
  if (instance) editors.set(id, instance as EditorHandle)
  else editors.delete(id)
}
watch(() => [...targets.entries()], async entries => {
  await nextTick()
  for (const [id, el] of entries) {
    if (targets.get(id) === el) editors.get(id)?.layout()
  }
}, { flush: 'post' })
onBeforeUnmount(() => editors.clear())
</script>

<template>
  <Teleport :to="targets.get('logs') ?? parking"><LogsPane /></Teleport>
  <Teleport :to="targets.get('agent') ?? parking"><AgentPanel /></Teleport>
  <Teleport v-for="tab in surfaces" :key="workspaceStore.workspacePath.value + ':' + identities.get(tab.id)"
    :to="targets.get(tab.id) ?? parking">
    <CodeEditor v-if="tab.kind === 'editor'" :path="tab.path"
      :ref="instance => register(tab.id, instance)"
      :md-view-mode="(previews.get(tab.id) ?? /\.md$/i.test(tab.path)) ? 'preview' : 'source'" />
  </Teleport>
</template>

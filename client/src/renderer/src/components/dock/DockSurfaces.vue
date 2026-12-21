<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, shallowReactive, watch } from 'vue'
import { layoutStore } from '../../stores/layout'
import { ideDockStore } from '../../stores/ideDock'
import { workspaceStore } from '../../stores/workspace'
import { initialZone, restoredLayout } from '../../stores/dockLayout'
import { toWorkspaceRelative } from '../../utils/workspacePaths'
import { moveOut } from './idePlacement'
import { activateDocument, bottomLogs, editors, previews, removeDocument, targets, type EditorHandle } from './placement'
import CodeEditor from '../CodeEditor.vue'
import LogsPane from '../LogsPane.vue'

// Lazy, single owner per open file. Parking keeps a hidden editor's undo stack and save timer.
const parking = document.createElement('div')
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
  if (!before) return
  for (const tab of tabs) {
    if (before.some(old => old.id === tab.id)) continue
    if (tab.kind !== 'agent' && initialZone(tab.kind) !== 'right') moveOut(tab, 'open')
  }
}, { immediate: true, flush: 'post' })

watch([open, () => [...targets.keys()]], () => {
  for (const id of mounted) {
    if (open.value.some(tab => tab.id === id)) continue
    mounted.delete(id)
    previews.delete(id)
    removeDocument(id)
    if (id === 'logs') bottomLogs.value = undefined
  }
  for (const tab of open.value) if (targets.has(tab.id)) mounted.add(tab.id)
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
watch(() => layoutStore.state.editorReveal, reveal => {
  const path = reveal?.file ?? workspaceStore.state.activeEditorPath
  if (reveal && path) {
    const id = ideDockStore.fileTabId(path)
    if (/\.md$/i.test(path)) previews.set(id, false)
    workspaceStore.openEditorFile(path)
  }
})
onBeforeUnmount(() => editors.clear())
</script>

<template>
  <Teleport v-for="tab in surfaces" :key="workspaceStore.workspacePath.value + ':' + tab.id"
    :to="targets.get(tab.id) ?? parking">
    <LogsPane v-if="tab.kind === 'logs'" />
    <CodeEditor v-else-if="tab.kind === 'editor'" :path="tab.path"
      :ref="instance => register(tab.id, instance)"
      :md-view-mode="(previews.get(tab.id) ?? /\.md$/i.test(tab.path)) ? 'preview' : 'source'" />
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted } from 'vue'
import { savePendingLayoutOnExit } from './utils/workspaceUiPersist'
import { canCloseDocuments, installSaveSettings, saveAll, saveFile } from './stores/editorDocuments'
import { mouseHistory } from './python/navigation'
import EditorPicker from './components/EditorPicker.vue'
import WelcomeView from './components/WelcomeView.vue'
import Workbench from './components/Workbench.vue'
import { workspaceStore } from './stores/workspace'
import { layoutStore } from './stores/layout'
import { loadWindowChrome } from './composables/useWindowChrome'

const hasWorkspace = computed(() => !!workspaceStore.state.current)

let unsubAppLog: (() => void) | null = null
let unsubSdkProgress: (() => void) | null = null

function beforeUnload(event: BeforeUnloadEvent) {
  if (!canCloseDocuments()) {
    event.preventDefault()
    event.returnValue = false
    return
  }
  savePendingLayoutOnExit()
}
function saveShortcut(event: KeyboardEvent) {
  if (!hasWorkspace.value || event.isComposing || !(event.metaKey || event.ctrlKey) ||
      (event.code !== 'KeyS' && event.key.toLowerCase() !== 's') || event.shiftKey) return
  event.preventDefault()
  event.stopPropagation()
  if (event.repeat) return
  if (event.altKey) saveAll()
  else saveFile(workspaceStore.state.activeEditorPath)
}
const releaseSettings = installSaveSettings()
onMounted(() => {
  window.addEventListener('mousedown', mouseHistory, true)
  window.addEventListener('mouseup', mouseHistory, true)
  window.addEventListener('keydown', saveShortcut, true)
  window.addEventListener('beforeunload', beforeUnload)
  void nextTick(() => {
    window.api.notifyUiReady()
  })
  void loadWindowChrome()
  void workspaceStore.bootstrapPythonStatus()
  void workspaceStore.restoreLast()

  unsubAppLog = window.api.onAppLog((payload) => {
    layoutStore.appendLog(payload.message, {
      source: payload.source,
      level: payload.level
    })
  })
  unsubSdkProgress = window.api.onPythonSdkProgress((payload) => {
    if (payload.phase === 'log' && payload.line) {
      layoutStore.appendLog(payload.line, { source: 'python', level: 'info' })
    } else if (payload.phase === 'error') {
      layoutStore.appendLog(payload.line || `sdk ${payload.op} failed`, {
        source: 'python',
        level: 'error'
      })
    } else if (payload.phase === 'start') {
      layoutStore.appendLog(`sdk ${payload.op} start`, { source: 'python', level: 'info' })
    } else if (payload.phase === 'done') {
      layoutStore.appendLog(`sdk ${payload.op} done`, { source: 'python', level: 'info' })
    }
  })
})

onUnmounted(() => {
  releaseSettings()
  window.removeEventListener('mousedown', mouseHistory, true)
  window.removeEventListener('mouseup', mouseHistory, true)
  window.removeEventListener('keydown', saveShortcut, true)
  window.removeEventListener('beforeunload', beforeUnload)
  unsubAppLog?.()
  unsubSdkProgress?.()
  unsubAppLog = null
  unsubSdkProgress = null
})
</script>

<template>
  <div class="app-shell">
    <WelcomeView v-if="!hasWorkspace" />
    <EditorPicker v-else />
    <Workbench v-if="hasWorkspace" />
  </div>
</template>

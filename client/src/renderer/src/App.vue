<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted } from 'vue'
import { savePendingLayoutOnExit } from './utils/workspaceUiPersist'
import WelcomeView from './components/WelcomeView.vue'
import Workbench from './components/Workbench.vue'
import { workspaceStore } from './stores/workspace'
import { layoutStore } from './stores/layout'
import { loadWindowChrome } from './composables/useWindowChrome'

const hasWorkspace = computed(() => !!workspaceStore.state.current)

let unsubAppLog: (() => void) | null = null
let unsubSdkProgress: (() => void) | null = null

onMounted(() => {
  window.addEventListener('beforeunload', savePendingLayoutOnExit)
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
  window.removeEventListener('beforeunload', savePendingLayoutOnExit)
  unsubAppLog?.()
  unsubSdkProgress?.()
  unsubAppLog = null
  unsubSdkProgress = null
})
</script>

<template>
  <div class="app-shell">
    <WelcomeView v-if="!hasWorkspace" />
    <Workbench v-else />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import WelcomeView from './components/WelcomeView.vue'
import Workbench from './components/Workbench.vue'
import { workspaceStore } from './stores/workspace'
import { loadWindowChrome } from './composables/useWindowChrome'

const hasWorkspace = computed(() => !!workspaceStore.state.current)

onMounted(() => {
  void loadWindowChrome()
  void workspaceStore.bootstrapPythonStatus()
  void workspaceStore.restoreLast()
})
</script>

<template>
  <div class="app-shell">
    <WelcomeView v-if="!hasWorkspace" />
    <Workbench v-else />
  </div>
</template>

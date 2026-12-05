<script setup lang="ts">
import { computed, onMounted } from 'vue'
import WelcomeView from './components/WelcomeView.vue'
import Workbench from './components/Workbench.vue'
import { workspaceStore } from './stores/workspace'

const hasWorkspace = computed(() => !!workspaceStore.state.current)

onMounted(() => {
  void workspaceStore.restoreLast()
})
</script>

<template>
  <div class="app-shell">
    <WelcomeView v-if="!hasWorkspace" />
    <Workbench v-else />
  </div>
</template>

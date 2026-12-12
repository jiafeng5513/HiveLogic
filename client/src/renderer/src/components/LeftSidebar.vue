<script setup lang="ts">
import { computed } from 'vue'
import LeftDockTree from './dock/LeftDockTree.vue'
import { leftDockStore, type LeftDockNode } from '../stores/leftDock'

/** readonly(store) widens tabs to readonly arrays; cast back for the renderer. */
const tree = computed(() => leftDockStore.state.tree as LeftDockNode | null)
</script>

<template>
  <aside class="panel left">
    <LeftDockTree v-if="tree" :node="tree" />
    <div v-else class="empty muted">左侧栏为空</div>
  </aside>
</template>

<style scoped>
.left {
  height: 100%;
  border: none;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.empty {
  padding: 16px 12px;
  font-size: 12px;
}
</style>

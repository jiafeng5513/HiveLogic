<script setup lang="ts">
import ParamsPanel from './ParamsPanel.vue'
import AgentPanel from './AgentPanel.vue'
import { layoutStore } from '../stores/layout'
</script>

<template>
  <aside class="right-dock">
    <div class="dock-tabs">
      <button
        type="button"
        class="tab"
        :class="{ active: layoutStore.state.rightTab === 'params' }"
        @click="layoutStore.setRightTab('params')"
      >
        参数
      </button>
      <button
        type="button"
        class="tab"
        :class="{ active: layoutStore.state.rightTab === 'agent' }"
        @click="layoutStore.setRightTab('agent')"
      >
        Agent
      </button>
    </div>
    <div class="dock-body">
      <ParamsPanel v-show="layoutStore.state.rightTab === 'params'" embedded />
      <AgentPanel v-show="layoutStore.state.rightTab === 'agent'" />
    </div>
  </aside>
</template>

<style scoped>
.right-dock {
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--border-soft);
  background: var(--bg-panel);
}

.dock-tabs {
  display: flex;
  gap: 2px;
  padding: 6px 8px 0;
  border-bottom: 1px solid var(--border-soft);
  flex-shrink: 0;
}

.tab {
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: 6px 6px 0 0;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
}

.tab:hover {
  color: var(--text);
  background: var(--bg-hover);
}

.tab.active {
  color: var(--text-strong);
  background: var(--bg-elevated);
}

.dock-body {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
</style>

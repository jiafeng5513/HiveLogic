<script setup lang="ts">
import { computed } from 'vue'
import { chartStore } from '../stores/chart'
import { workspaceStore } from '../stores/workspace'
import { tabsStore } from '../stores/tabs'

const feedLabel = computed(() => {
  switch (chartStore.state.feedStatus) {
    case 'live':
      return 'Binance · 已连接'
    case 'connecting':
      return 'Binance · 连接中'
    case 'error':
      return 'Binance · 错误'
    default:
      return 'Binance · 空闲'
  }
})

const feedClass = computed(() => chartStore.state.feedStatus)
const pythonLabel = computed(() => {
  switch (workspaceStore.state.pythonStatus) {
    case 'running':
      return `Python · 运行中${workspaceStore.state.pythonPort ? ` :${workspaceStore.state.pythonPort}` : ''}`
    case 'starting':
      return 'Python · 启动中'
    case 'error':
      return 'Python · 错误'
    default:
      return 'Python · 未启动'
  }
})
const pythonClass = computed(() => {
  switch (workspaceStore.state.pythonStatus) {
    case 'running':
      return 'ok'
    case 'error':
      return 'error'
    case 'starting':
      return 'connecting'
    default:
      return 'warn'
  }
})
</script>

<template>
  <footer class="statusbar">
    <span class="item" :class="feedClass">{{ feedLabel }}</span>
    <span v-if="tabsStore.activeChartSymbol.value" class="item">
      {{ tabsStore.activeChartSymbol.value }}
    </span>
    <span class="item">数据 {{ chartStore.freshnessLabel.value }}</span>
    <span
      class="item"
      :class="pythonClass"
      :title="workspaceStore.state.pythonLastError || undefined"
    >
      {{ pythonLabel }}
    </span>
    <span class="spacer" />
    <span class="item path" :title="workspaceStore.workspacePath.value">
      {{ workspaceStore.workspacePath.value }}
    </span>
  </footer>
</template>

<style scoped>
.statusbar {
  height: var(--statusbar-h);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 10px;
  border-top: 1px solid var(--border);
  background: #0078d4;
  color: #f5f5f5;
  flex-shrink: 0;
  font-size: 12px;
}

.item.connecting {
  opacity: 0.85;
}

.item.error {
  background: var(--danger);
  padding: 0 6px;
  border-radius: 3px;
}

.item.warn {
  opacity: 0.9;
}

.item.ok {
  opacity: 1;
}

.spacer {
  flex: 1;
}

.path {
  max-width: 45vw;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0.9;
  font-family: var(--font-mono);
}
</style>

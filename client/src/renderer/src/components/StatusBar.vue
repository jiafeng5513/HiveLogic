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
  const err = workspaceStore.state.pythonLastError || ''
  if (err.includes('未配置') || err.includes('sdk/.venv')) {
    return 'Python · 未配置'
  }
  switch (workspaceStore.state.pythonStatus) {
    case 'running':
      return `Python · 运行中${workspaceStore.state.pythonPort ? ` :${workspaceStore.state.pythonPort}` : ''}`
    case 'starting':
      return 'Python · 启动中'
    case 'error':
      return err.includes('不合格') || err.includes('doctor') ? 'Python · 不可用' : 'Python · 错误'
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

function openPythonSettings(): void {
  tabsStore.openSettingsTab()
  requestAnimationFrame(() => {
    window.dispatchEvent(new CustomEvent('hivelogic:settings-section', { detail: 'python' }))
  })
}
</script>

<template>
  <footer class="statusbar">
    <span class="item" :class="feedClass">{{ feedLabel }}</span>
    <span v-if="tabsStore.activeChartSymbol.value" class="item">
      {{ tabsStore.activeChartSymbol.value }}
    </span>
    <span class="item">数据 {{ chartStore.freshnessLabel.value }}</span>
    <button
      type="button"
      class="item python-btn"
      :class="pythonClass"
      :title="workspaceStore.state.pythonLastError || '打开 Python 环境设置'"
      @click="openPythonSettings"
    >
      {{ pythonLabel }}
    </button>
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

.python-btn {
  font: inherit;
  color: inherit;
  border: none;
  cursor: pointer;
  background: transparent;
}

.python-btn:hover {
  text-decoration: underline;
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

<script setup lang="ts">
import McpPair from './McpPair.vue'
const showBridge = import.meta.env.DEV && ['darwin', 'win32'].includes(window.electron.process.platform)
import { showProblems } from '../composables/problemNavigation'
import { counts, problems } from '../stores/problems'
import { languageStatus, retryLanguage } from '../stores/language'
import { computed } from 'vue'
import { version as appVersion } from '../../../../package.json'
import { workspaceStore } from '../stores/workspace'
import { activeIndicatorErrors } from '../python/orchestrator'
import { tabsStore } from '../stores/tabs'
import { formatShortcut } from '../stores/shortcuts'

const failures = computed(activeIndicatorErrors)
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
    <McpPair v-if="showBridge" />
    <span class="item">版本 {{ appVersion }}</span>
    <button
      type="button"
      class="item python-btn"
      :class="pythonClass"
      :title="workspaceStore.state.pythonLastError || '打开 Python 环境设置'"
      @click="openPythonSettings"
    >
      {{ pythonLabel }}
    </button>
    <button v-if="languageStatus?.state === 'error'" class="item python-btn error"
      :title="languageStatus.message" @click="retryLanguage">代码提示不可用 · 重试</button>
    <span v-else-if="languageStatus?.state === 'starting'" class="item">代码提示启动中…</span>
    <button class="item python-btn" :title="'打开 Python 静态检查问题 · ' + formatShortcut('nextProblem') + ' 下一项 / ' + formatShortcut('prevProblem') + ' 上一项'" @click="showProblems">
      问题 {{ problems.length }} · 错误 {{ counts[1] }} · 警告 {{ counts[2] }}
    </button>
    <span v-if="failures.length" class="item" role="status" :title="failures.join('\n')">
      ⚠ {{ failures.length }} 个指标更新失败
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

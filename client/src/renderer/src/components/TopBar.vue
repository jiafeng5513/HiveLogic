<script setup lang="ts">
import { chartStore } from '../stores/chart'
import { workspaceStore } from '../stores/workspace'

async function switchWorkspace(): Promise<void> {
  await workspaceStore.pickOpen()
}
</script>

<template>
  <header class="topbar">
    <button
      class="workspace"
      type="button"
      :title="workspaceStore.workspacePath.value"
      @click="switchWorkspace"
    >
      {{ workspaceStore.workspaceName.value }}
    </button>
    <div class="divider" />
    <span class="hint muted">品种 / 周期 / 画线 / 指标由图表工具条提供</span>
    <div class="spacer" />
    <button class="ghost" type="button" @click="chartStore.toggleRightPanel">
      {{ chartStore.state.rightPanelOpen ? '收起参数' : '参数' }}
    </button>
  </header>
</template>

<style scoped>
.topbar {
  height: var(--topbar-h);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-panel);
  flex-shrink: 0;
}

.workspace {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 4px 8px;
  border-radius: 4px;
  font-weight: 600;
  color: var(--text-strong);
}

.divider {
  width: 1px;
  height: 18px;
  background: var(--border);
}

.hint {
  font-size: 12px;
}

.spacer {
  flex: 1;
}

.ghost {
  height: 26px;
  padding: 0 10px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--bg-elevated);
}
</style>

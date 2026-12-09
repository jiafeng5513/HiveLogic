<script setup lang="ts">
import GlobalMenu from './GlobalMenu.vue'
import TabBar from './TabBar.vue'
import WindowControls from './WindowControls.vue'
import { layoutStore, type WorkbenchMode } from '../stores/layout'
import { useWindowChrome } from '../composables/useWindowChrome'

const { chrome } = useWindowChrome()

const modes: { id: WorkbenchMode; label: string }[] = [
  { id: 'watch', label: '盯盘' },
  { id: 'code', label: '编码' },
  { id: 'agent', label: 'Agent' }
]
</script>

<template>
  <header
    class="chrome titlebar"
    :style="{
      paddingLeft: `max(8px, ${chrome.leftInset}px)`,
      paddingRight: chrome.usesNativeControls ? `${chrome.rightInset}px` : '0'
    }"
  >
    <div class="drag-fill" aria-hidden="true" />
    <div class="chrome-inner">
      <GlobalMenu />
      <div class="divider" />
      <TabBar />
      <div class="mode-group" role="group" aria-label="布局模式">
        <button
          v-for="m in modes"
          :key="m.id"
          type="button"
          class="mode-btn"
          :class="{ active: layoutStore.state.mode === m.id }"
          @click="layoutStore.setMode(m.id)"
        >
          {{ m.label }}
        </button>
      </div>
      <WindowControls v-if="!chrome.usesNativeControls" />
    </div>
  </header>
</template>

<style scoped>
.chrome {
  position: relative;
  height: var(--topbar-h);
  min-height: 44px;
  flex-shrink: 0;
  border-bottom: 1px solid var(--border);
  background: var(--bg-panel);
  user-select: none;
}

.drag-fill {
  position: absolute;
  inset: 0;
  -webkit-app-region: drag;
}

.chrome-inner {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 100%;
  min-width: 0;
  padding-right: 4px;
  -webkit-app-region: drag;
}

.divider {
  width: 1px;
  height: 18px;
  background: var(--border);
  flex-shrink: 0;
  -webkit-app-region: drag;
}

.mode-group {
  display: inline-flex;
  flex-shrink: 0;
  margin-left: 4px;
  padding: 2px;
  gap: 2px;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--bg-app);
  -webkit-app-region: no-drag;
}

.mode-btn {
  height: 24px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
}

.mode-btn:hover {
  color: var(--text);
  background: var(--bg-hover);
}

.mode-btn.active {
  color: var(--text-strong);
  background: var(--bg-elevated);
}
</style>

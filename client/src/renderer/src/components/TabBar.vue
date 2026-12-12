<script setup lang="ts">
import { tabsStore } from '../stores/tabs'

function onMiddleClick(event: MouseEvent, tabId: string): void {
  if (event.button === 1) {
    event.preventDefault()
    tabsStore.closeTab(tabId)
  }
}
</script>

<template>
  <div class="tabbar" role="tablist">
    <div class="tabs-row">
      <button
        v-for="tab in tabsStore.state.tabs"
        :key="tab.id"
        class="tab"
        :class="{
          active: tab.id === tabsStore.state.activeTabId,
          settings: tab.kind === 'settings',
          newtab: tab.kind === 'newtab',
          screener: tab.kind === 'screener'
        }"
        type="button"
        role="tab"
        :aria-selected="tab.id === tabsStore.state.activeTabId"
        @click="tabsStore.setActive(tab.id)"
        @mousedown="onMiddleClick($event, tab.id)"
      >
        <span class="title">{{ tab.title }}</span>
        <span class="close" title="关闭" @click.stop="tabsStore.closeTab(tab.id)">×</span>
      </button>
      <button class="add" type="button" title="新标签页" @click="tabsStore.openNewTab()">
        +
      </button>
    </div>
    <div class="drag-rest" aria-hidden="true" />
  </div>
</template>

<style scoped>
.tabbar {
  display: flex;
  align-items: stretch;
  flex: 1;
  min-width: 0;
  height: 100%;
}

.tabs-row {
  display: flex;
  align-items: stretch;
  gap: 2px;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
  -webkit-app-region: no-drag;
}

.drag-rest {
  flex: 1 1 auto;
  min-width: 24px;
  height: 100%;
  -webkit-app-region: drag;
}

.tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 160px;
  height: calc(100% - 4px);
  margin-top: 4px;
  padding: 0 8px 0 12px;
  border: none;
  border-radius: 6px 6px 0 0;
  background: transparent;
  color: var(--text-muted);
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}

.tab:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.tab.active {
  background: var(--bg-elevated);
  color: var(--text-strong);
}

.tab.settings .title,
.tab.newtab .title,
.tab.screener .title {
  font-style: italic;
}

.title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 4px;
  font-size: 14px;
  line-height: 1;
  opacity: 0.55;
}

.close:hover {
  opacity: 1;
  background: var(--bg-active);
}

.add {
  width: 28px;
  flex-shrink: 0;
  border: none;
  border-radius: 6px;
  color: var(--text-muted);
  font-size: 16px;
  -webkit-app-region: no-drag;
}

.add:hover {
  background: var(--bg-hover);
  color: var(--text-strong);
}
</style>

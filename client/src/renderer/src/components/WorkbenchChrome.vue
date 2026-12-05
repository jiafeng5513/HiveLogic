<script setup lang="ts">
import GlobalMenu from './GlobalMenu.vue'
import TabBar from './TabBar.vue'
import WindowControls from './WindowControls.vue'
import { useWindowChrome } from '../composables/useWindowChrome'

const { chrome } = useWindowChrome()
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
</style>

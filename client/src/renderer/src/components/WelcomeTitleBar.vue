<script setup lang="ts">
import WindowControls from './WindowControls.vue'
import { useWindowChrome } from '../composables/useWindowChrome'

const { chrome } = useWindowChrome()
</script>

<template>
  <header
    class="welcome-titlebar titlebar"
    :style="{
      paddingLeft: `max(12px, ${chrome.leftInset}px)`,
      paddingRight: chrome.usesNativeControls ? `${chrome.rightInset}px` : '0'
    }"
  >
    <div class="drag-fill" aria-hidden="true" />
    <div class="inner">
      <span class="brand">HiveLogic</span>
      <span class="spacer" />
      <WindowControls v-if="!chrome.usesNativeControls" />
    </div>
  </header>
</template>

<style scoped>
.welcome-titlebar {
  position: relative;
  height: var(--topbar-h);
  flex-shrink: 0;
  border-bottom: 1px solid var(--border-soft);
  background: rgba(37, 37, 38, 0.92);
  user-select: none;
}

.drag-fill {
  position: absolute;
  inset: 0;
  -webkit-app-region: drag;
}

.inner {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  height: 100%;
  min-width: 0;
}

.brand {
  font-weight: 650;
  color: var(--text-strong);
  letter-spacing: 0.02em;
  -webkit-app-region: no-drag;
}

.spacer {
  flex: 1;
  height: 100%;
}
</style>

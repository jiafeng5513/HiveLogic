<script setup lang="ts">
import WindowControls from './WindowControls.vue'
import { useWindowChrome } from '../composables/useWindowChrome'
import brandIcon from '../assets/brand/icon.svg'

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
      <span class="brand" aria-label="HiveLogic">
        <img class="brand-icon" :src="brandIcon" width="18" height="18" alt="" />
        <span class="brand-name">
          <span class="brand-hive">Hive</span><span class="brand-logic">Logic</span>
        </span>
      </span>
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
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 650;
  letter-spacing: 0.02em;
  -webkit-app-region: no-drag;
}

.brand-icon {
  width: 18px;
  height: 18px;
  border-radius: 3px;
}

.brand-name {
  line-height: 1;
}

.brand-hive {
  color: var(--accent);
}

.brand-logic {
  color: var(--text-strong);
}

.spacer {
  flex: 1;
  height: 100%;
}
</style>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'

const maximized = ref(false)

async function refresh(): Promise<void> {
  maximized.value = await window.api.windowIsMaximized()
}

function minimize(): void {
  void window.api.windowMinimize()
}

function toggleMaximize(): void {
  void window.api.windowMaximize().then(refresh)
}

function closeWindow(): void {
  void window.api.windowClose()
}

onMounted(() => {
  void refresh()
  window.addEventListener('resize', refresh)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', refresh)
})
</script>

<template>
  <div class="window-controls" role="group" aria-label="窗口控制">
    <button type="button" class="cap" title="最小化" aria-label="最小化" @click="minimize">
      <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
        <path d="M1 5h8" fill="none" stroke="currentColor" stroke-width="1" />
      </svg>
    </button>
    <button
      type="button"
      class="cap"
      :title="maximized ? '还原' : '最大化'"
      :aria-label="maximized ? '还原' : '最大化'"
      @click="toggleMaximize"
    >
      <svg v-if="!maximized" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
        <rect x="1.5" y="1.5" width="7" height="7" fill="none" stroke="currentColor" stroke-width="1" />
      </svg>
      <svg v-else viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
        <path
          d="M3 3.5V2h5v5H6.5M2 4h5v5H2V4z"
          fill="none"
          stroke="currentColor"
          stroke-width="1"
        />
      </svg>
    </button>
    <button type="button" class="cap close" title="关闭" aria-label="关闭" @click="closeWindow">
      <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
        <path d="M2 2l6 6M8 2L2 8" fill="none" stroke="currentColor" stroke-width="1.1" />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.window-controls {
  display: flex;
  align-items: stretch;
  align-self: stretch;
  height: 100%;
  margin: 0;
  padding: 0;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}

.cap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 100%;
  margin: 0;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text-muted);
  line-height: 0;
}

.cap:hover {
  background: var(--bg-hover);
  color: var(--text-strong);
}

.cap.close:hover {
  background: #e81123;
  color: #fff;
}

.cap:active {
  background: var(--bg-active);
}

.cap.close:active {
  background: #c50f1f;
}
</style>

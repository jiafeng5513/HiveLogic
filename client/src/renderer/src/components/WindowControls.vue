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
  <div class="window-controls">
    <button type="button" title="最小化" @click="minimize">─</button>
    <button type="button" :title="maximized ? '还原' : '最大化'" @click="toggleMaximize">
      {{ maximized ? '❐' : '□' }}
    </button>
    <button class="close" type="button" title="关闭" @click="closeWindow">×</button>
  </div>
</template>

<style scoped>
.window-controls {
  display: flex;
  align-items: stretch;
  height: 100%;
  margin-left: 4px;
  -webkit-app-region: no-drag;
}

button {
  width: 46px;
  border: none;
  background: transparent;
  color: var(--text);
  font-size: 12px;
}

button:hover {
  background: var(--bg-hover);
}

button.close:hover {
  background: #e81123;
  color: #fff;
}
</style>

<script setup lang="ts">
import type { Zone } from './placement'
defineProps<{ to: Zone }>()
defineEmits<{ move: [] }>()
const labels = { main: '移至主标签页', right: '移至右栏', bottom: '移至底部' }
</script>

<template>
  <select class="move-menu" :title="labels[to]" :aria-label="labels[to]"
    @click.stop @mousedown.stop @change="($event.target as HTMLSelectElement).selectedIndex = 0; $emit('move')">
    <option disabled selected>⋯</option>
    <option>{{ labels[to] }}</option>
  </select>
</template>

<style scoped>
.move-menu { appearance: none; flex: none; width: 22px; height: 22px; padding: 0; text-align: center;
  font: inherit; color: var(--text-muted); background: var(--bg-panel); border: none; border-radius: 4px;
  cursor: pointer; -webkit-app-region: no-drag }
.move-menu:hover { color: var(--text-strong); background: var(--bg-hover) }
</style>

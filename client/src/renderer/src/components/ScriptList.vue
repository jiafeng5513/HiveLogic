<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { IndicatorFile } from '../../../shared/ipc'

const props = defineProps<{ files: readonly IndicatorFile[]; reveal?: string | null }>()
const query = ref('')
watch(() => props.reveal, name => {
  if (name && !name.toLowerCase().includes(query.value.trim().toLowerCase())) query.value = ''
})
const collapsed = ref(new Set<string>())
const rows = computed(() => {
  const result: { label: string; path: string; depth: number; file?: IndicatorFile }[] = []
  const seen = new Set<string>()
  const search = query.value.trim().toLowerCase()
  for (const file of props.files) {
    if (!file.name.toLowerCase().includes(search)) continue
    const parts = file.name.split('/')
    let path = ''
    let hidden = false
    for (const [depth, label] of parts.slice(0, -1).entries()) {
      path += label + '/'
      if (!seen.has(path)) {
        result.push({ label, path, depth })
        seen.add(path)
      }
      if (!search && collapsed.value.has(path)) {
        hidden = true
        break
      }
    }
    if (!hidden) result.push({ label: parts.at(-1)!, path: file.path, depth: parts.length - 1, file })
  }
  return result
})
function toggle(path: string) {
  query.value = ''
  if (!collapsed.value.delete(path)) collapsed.value.add(path)
}
</script>

<template>
  <li class="search"><input v-model="query" placeholder="搜索脚本或目录" type="search" /></li>
  <li v-if="!rows.length" class="empty">{{ files.length ? '无匹配文件' : '暂无脚本' }}</li>
  <template v-for="row of rows" :key="row.path">
    <slot v-if="row.file" :file="row.file" :label="row.label" :indent="row.depth * 12 + 'px'" />
    <li v-else>
      <button :style="{ paddingLeft: 10 + row.depth * 12 + 'px' }" @click="toggle(row.path)"
        :aria-expanded="!!query || !collapsed.has(row.path)">
        {{ !query && collapsed.has(row.path) ? '▸' : '▾' }} {{ row.label }}
      </button>
    </li>
  </template>
</template>

<style scoped>
.search, .empty { padding: 4px 8px; color: var(--text-muted) }
input, button { width: 100%; font: inherit; color: var(--text); text-align: left; padding: 5px 8px; border: none; background: transparent }
input { background: var(--bg-active); border-radius: 4px }
button:hover { background: var(--bg-hover) }
</style>

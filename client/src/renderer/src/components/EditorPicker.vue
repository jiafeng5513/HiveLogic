<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { picker, codeHits } from '../stores/editorNavigation'
import { openText } from '../stores/editorDocuments'
import { workspaceStore } from '../stores/workspace'
import { quickFiles, searchableFiles, searchText, type Hit } from '../utils/editorSearch'

const dialog = ref<HTMLDialogElement>()
const field = ref<HTMLInputElement>()
const query = ref('')
const cursor = ref(0)
const busy = ref(false)
const skipped = ref(0)
const hits = shallowRef<Hit[]>([])
const files = computed(() => searchableFiles(workspaceStore.state.workspaceTree))
const searching = computed(() => picker.value === 'text')

const resultTitle = computed(() => {
  switch (picker.value) {
    case 'symbols': return '当前文件符号'
    case 'references': return '查找引用'
    case 'definitions': return '选择定义'
    default: return ''
  }
})

function shortcut(e: KeyboardEvent) {
  if (e.isComposing || (!picker.value && document.querySelector('dialog[open]'))) return
  const mod = e.ctrlKey || e.metaKey
  const code = e.code && e.code !== 'Unidentified' ? e.code :
    (e.key.length === 1 ? 'Key' + e.key.toUpperCase() : e.key)
  const filesKey = mod && !e.altKey && !e.shiftKey && code === 'KeyP'
  const textKey = mod && !e.altKey && e.shiftKey && code === 'KeyF'
  const arrow = !mod && e.altKey && !e.shiftKey && ['ArrowLeft', 'ArrowRight'].includes(code)
  const minus = /Mac/.test(navigator.platform) && e.ctrlKey && !e.altKey && e.code === 'Minus'
  if (filesKey || textKey) picker.value = filesKey ? 'files' : 'text'
  else if (!picker.value && (arrow || minus)) {
    if (arrow && /Mac/.test(navigator.platform)) return // Option+arrow moves by word.
    workspaceStore.go(e.shiftKey || code === 'ArrowRight' ? 'forward' : 'back')
  } else return
  e.preventDefault()
  e.stopImmediatePropagation()
}
onMounted(() => window.addEventListener('keydown', shortcut, true))
onUnmounted(() => window.removeEventListener('keydown', shortcut, true))

watch(picker, mode => {
  query.value = ''
  if (!resultTitle.value) codeHits.value = []
  if (!mode) return dialog.value?.close()
  if (!dialog.value?.open) dialog.value?.showModal()
  void nextTick(() => field.value?.focus())
})
watch([picker, query, files], ([mode, value, entries], _, cleanup) => {
  cursor.value = skipped.value = 0
  busy.value = false
  hits.value = []
  if (!mode) return
  if (mode === 'files') {
    hits.value = quickFiles(entries, value).slice(0, 300)
    return
  }
  if (mode !== 'text') {
    const term = value.trim().toLowerCase()
    hits.value = codeHits.value.filter(h => [h.excerpt, h.name, h.line].join(' ').toLowerCase().includes(term))
    return
  }
  if (!value) return
  busy.value = true
  let stale = false
  const timer = window.setTimeout(async () => {
    const found = await searchText(entries, value, window.api.readTextFile, openText, () => stale)
    if (stale) return
    hits.value = found.hits
    skipped.value = found.skipped
    busy.value = false
  }, 160)
  cleanup(() => { stale = true; window.clearTimeout(timer) })
})
function choose(hit?: Hit) {
  if (!hit) return
  picker.value = undefined
  dialog.value?.close()
  workspaceStore.navigate({ path: hit.path, line: hit.line, column: hit.column, length: hit.length })
}
function move(delta: number) {
  const n = hits.value.length
  if (!n) return
  cursor.value = (cursor.value + delta + n) % n
  dialog.value?.querySelectorAll('li')[cursor.value]?.scrollIntoView({ block: 'nearest' })
}
</script>

<template>
  <dialog ref="dialog" aria-label="编辑器导航" @cancel.prevent="picker = undefined" @click.self="picker = undefined">
    <section>
      <header>
        <strong v-if="resultTitle">{{ resultTitle }}</strong>
        <button :class="{ on: picker === 'files' }" @click="picker = 'files'">快速打开</button>
        <button :class="{ on: searching }" @click="picker = 'text'">工作区搜索</button>
        <button aria-label="关闭" @click="picker = undefined">×</button>
      </header>
      <input ref="field" v-model="query" :placeholder="resultTitle ? '筛选' + resultTitle : searching ? '搜索文本，包含未保存的修改' : '输入文件名或部分路径'"
        :aria-label="resultTitle || (searching ? '搜索文本' : '查找文件')" autocomplete="off" spellcheck="false"
        @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
        @keydown.enter.prevent.stop="!$event.isComposing && choose(hits[cursor])" />
      <ul :key="query" role="listbox">
        <li v-for="(hit, i) in hits" :key="i" role="option" :aria-selected="cursor === i"
          @click="choose(hit)" @mousemove="cursor = i">
          <span v-if="hit.excerpt">{{ hit.excerpt }}</span>
          <span :class="{ muted: hit.line }">{{ hit.name }}{{ hit.line ? ' · ' + hit.line + ':' + hit.column : '' }}</span>
        </li>
      </ul>
      <footer>{{ busy ? '正在搜索…' : searching && !query ? '不区分大小写，按原文匹配' :
        !hits.length ? '没有匹配结果' : picker === 'files' && hits.length === 300 ? '显示前 300 项' : hits.length + ' 项' }}
        <span v-if="skipped"> · 跳过 {{ skipped }} 个大文件、二进制或不可读文件</span>
        <span class="keys">↑ ↓ 选择　Enter 打开　Esc 关闭</span>
      </footer>
    </section>
  </dialog>
</template>

<style scoped>
dialog { margin: 9vh auto auto; width: min(620px, 88vw); padding: 0; background: var(--bg-panel); color: var(--text); border: 1px solid var(--border-soft); border-radius: 8px; box-shadow: 0 10px 44px #0008; font-size: 13px }
dialog::backdrop { background: #0003 }
section { padding: 10px }
header { display: flex; gap: 6px; margin-bottom: 8px }
button, input { color: inherit; font: inherit; background: transparent; padding: 6px 10px; border: none; border-radius: 4px }
button:last-child, .keys { margin-left: auto }
button { cursor: pointer }
button:hover, li:hover { background: var(--bg-hover) }
button.on, li[aria-selected=true] { background: var(--accent-soft); color: var(--text-strong) }
input { width: 100%; background: var(--bg-active); outline: 1px solid var(--accent); box-sizing: border-box }
ul { margin: 8px 0; padding: 0; list-style: none; max-height: 49vh; overflow: auto }
li { cursor: pointer; padding: 6px 10px; border-radius: 4px }
li span { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
footer, .muted { color: var(--text-muted); font-size: 12px }
footer { display: flex; gap: 4px; padding: 4px }
</style>

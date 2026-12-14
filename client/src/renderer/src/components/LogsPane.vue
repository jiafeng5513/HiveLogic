<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { layoutStore } from '../stores/layout'
import { workspaceStore } from '../stores/workspace'

const paneRef = ref<HTMLElement | null>(null)
/** Follow the newest line unless the user scrolls up. */
const stickToBottom = ref(true)

function onScroll(): void {
  const el = paneRef.value
  if (!el) return
  stickToBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 48
}

async function scrollToBottom(): Promise<void> {
  await nextTick()
  const el = paneRef.value
  if (!el || !stickToBottom.value) return
  el.scrollTop = el.scrollHeight
}

watch(
  () => layoutStore.state.logs.length,
  () => {
    void scrollToBottom()
  }
)

function onLogClick(entry: { file?: string | null; line?: number | null }): void {
  // Don't navigate when the user is selecting text to copy.
  const selected = window.getSelection()?.toString()
  if (selected) return
  if (!entry.file && entry.line == null) return
  if (entry.file) workspaceStore.openEditorFile(entry.file)
  layoutStore.revealInEditor(entry.file, entry.line)
}
</script>

<template>
  <div ref="paneRef" class="logs-pane" @scroll="onScroll">
    <div
      v-for="entry in layoutStore.state.logs"
      :key="entry.id"
      class="log-line"
      :class="{ clickable: entry.file || entry.line }"
      :title="entry.file || entry.line ? '单击跳转（选中文本时可复制）' : undefined"
      @click="onLogClick(entry)"
    >
      {{ entry.text }}
    </div>
  </div>
</template>

<style scoped>
.logs-pane {
  height: 100%;
  overflow: auto;
  background: #1a1a1a;
  padding: 6px 0;
  user-select: text;
  -webkit-user-select: text;
  cursor: text;
}

.log-line {
  display: block;
  width: 100%;
  margin: 0;
  padding: 2px 10px;
  border: 0;
  background: transparent;
  color: #c8c8c8;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.45;
  text-align: left;
  white-space: pre-wrap;
  word-break: break-all;
  user-select: text;
  -webkit-user-select: text;
}

.log-line.clickable {
  color: #9cdcfe;
  cursor: pointer;
}

.log-line.clickable:hover {
  background: rgba(255, 255, 255, 0.04);
}
</style>

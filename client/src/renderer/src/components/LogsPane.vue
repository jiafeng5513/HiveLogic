<script setup lang="ts">
import { layoutStore } from '../stores/layout'
import { workspaceStore } from '../stores/workspace'

function onLogClick(entry: { file?: string | null; line?: number | null }): void {
  if (!entry.file && entry.line == null) return
  if (entry.file) workspaceStore.openEditorFile(entry.file)
  layoutStore.revealInEditor(entry.file, entry.line)
}
</script>

<template>
  <div class="logs-pane">
    <button
      v-for="entry in layoutStore.state.logs"
      :key="entry.id"
      type="button"
      class="log-line"
      :class="{ clickable: entry.file || entry.line }"
      @click="onLogClick(entry)"
    >
      {{ entry.text }}
    </button>
  </div>
</template>

<style scoped>
.logs-pane {
  height: 100%;
  overflow: auto;
  background: #1a1a1a;
  padding: 6px 0;
  display: flex;
  flex-direction: column;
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
}

.log-line.clickable {
  color: #9cdcfe;
  cursor: pointer;
}

.log-line.clickable:hover {
  background: rgba(255, 255, 255, 0.04);
}
</style>

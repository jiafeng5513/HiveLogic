<script setup lang="ts">
import { editorExpanded } from './dock/placement'
import { changeEditorLayout } from '../composables/editorLayout'
import { formatShortcut } from '../stores/shortcuts'
</script>

<template>
  <button type="button" class="expand-editor" :title="(editorExpanded ? '还原工作区' : '最大化编辑工作区') + ' (' + formatShortcut('toggleEditorExpand') + ')'"
    @mousedown.prevent @click="changeEditorLayout()">
    <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" fill="none" stroke-width="1.4">
      <path :d="editorExpanded ? 'M2 6h4V2m4 0v4h4M2 10h4v4m4 0v-4h4' : 'M2 6V2h4m4 0h4v4M2 10v4h4m4 0h4v-4'" />
    </svg>
  </button>
</template>

<style scoped>
.expand-editor { flex: none; display: grid; place-items: center; width: 28px; height: 28px; background: transparent; color: var(--text-muted); border: 0; border-radius: 4px; cursor: pointer; -webkit-app-region: no-drag }
.expand-editor:hover { background: var(--bg-hover); color: var(--text-strong) }
</style>

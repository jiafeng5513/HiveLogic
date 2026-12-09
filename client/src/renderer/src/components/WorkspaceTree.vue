<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import type { WorkspaceTreeNode } from '../../../shared/ipc'
import { workspaceStore } from '../stores/workspace'
import WorkspaceTreeNodeRow from './WorkspaceTreeNode.vue'

const props = defineProps<{
  nodes: WorkspaceTreeNode[]
  activePath?: string | null
}>()

const emit = defineEmits<{
  openFile: [path: string]
}>()

const expanded = reactive<Record<string, boolean>>({})
const rootName = computed(() => workspaceStore.state.current?.name || 'workspace')

watch(
  () => props.nodes,
  (nodes) => {
    for (const n of nodes) {
      if (n.kind === 'dir' && expanded[n.path] === undefined) {
        expanded[n.path] =
          n.name === 'indicators' || n.name === 'strategies' || n.name === '.hivelogic'
      }
    }
  },
  { immediate: true, deep: true }
)

function toggle(node: WorkspaceTreeNode): void {
  if (node.kind !== 'dir') return
  expanded[node.path] = !expanded[node.path]
}
</script>

<template>
  <div class="ws-tree">
    <div class="root-row">
      <span class="chev open" aria-hidden="true" />
      <span class="icon folder" aria-hidden="true" />
      <span class="label root">{{ rootName }}</span>
    </div>
    <ul class="tree-list" role="tree">
      <WorkspaceTreeNodeRow
        v-for="node in nodes"
        :key="node.path"
        :node="node"
        :depth="0"
        :expanded="expanded"
        :active-path="activePath"
        @toggle="toggle"
        @open-file="emit('openFile', $event)"
      />
    </ul>
  </div>
</template>

<style scoped>
.ws-tree {
  height: 100%;
  overflow: auto;
  padding: 4px 0 8px;
  font-size: 12px;
  user-select: none;
}

.root-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px 6px;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  font-size: 11px;
}

.tree-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.root-row .chev.open::before,
:deep(.chev.open)::before {
  content: '▼';
}

:deep(.chev.closed)::before {
  content: '▶';
}

:deep(.chev.leaf)::before {
  content: '';
}

.root-row .chev,
:deep(.chev) {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 9px;
}

.root-row .icon,
:deep(.icon) {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  font-size: 11px;
  line-height: 1;
}

.root-row .icon.folder::before,
:deep(.icon.folder)::before,
:deep(.icon.folder-open)::before {
  content: '📁';
}

:deep(.icon.file)::before,
:deep(.icon.ext-md)::before,
:deep(.icon.ext-json)::before,
:deep(.icon.ext-txt)::before {
  content: '📄';
}

:deep(.icon.ext-py)::before {
  content: '🐍';
}

.root-row .label,
:deep(.label) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.root-row .label.root {
  font-weight: 600;
}

:deep(.tree-row) {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 22px;
  padding-right: 8px;
  cursor: pointer;
  color: var(--text);
}

:deep(.tree-row:hover) {
  background: var(--bg-hover);
}

:deep(.tree-row.active) {
  background: var(--accent-soft);
  color: var(--text-strong);
}
</style>

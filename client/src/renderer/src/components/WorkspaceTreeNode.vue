<script setup lang="ts">
import { byFile, severityLabels } from '../stores/problems'
import { computed } from 'vue'
import { previewTabs } from '../stores/editorDocuments'
import { ideDockStore } from '../stores/ideDock'
import type { WorkspaceTreeNode } from '../../../shared/ipc'

defineOptions({ name: 'WorkspaceTreeNode' })

const props = defineProps<{
  node: WorkspaceTreeNode
  depth: number
  expanded: Record<string, boolean>
  activePath?: string | null
  filterQuery?: string
}>()

const emit = defineEmits<{
  toggle: [node: WorkspaceTreeNode]
  openFile: [path: string]
}>()

const open = computed(() => props.node.kind === 'dir' && !!props.expanded[props.node.path])
const issues = computed(() => byFile.get(props.node.path))
const worst = computed(() => issues.value?.reduce((n, p) => Math.min(n, p.severity), 4) ?? 4)
const pad = computed(() => 8 + props.depth * 12)
const active = computed(() => {
  if (!props.activePath) return false
  return (
    props.activePath.replace(/\\/g, '/').toLowerCase() ===
    props.node.path.replace(/\\/g, '/').toLowerCase()
  )
})

const iconClass = computed(() => {
  if (props.node.kind === 'dir') return open.value ? 'folder-open' : 'folder'
  const i = props.node.name.lastIndexOf('.')
  if (i < 0) return 'file'
  return `file ext-${props.node.name.slice(i + 1).toLowerCase()}`
})

function matchesQuery(node: WorkspaceTreeNode, q: string): boolean {
  if (node.name.toLowerCase().includes(q)) return true
  if (node.kind === 'dir' && node.children?.length) {
    return node.children.some((c) => matchesQuery(c, q))
  }
  return false
}

const visibleChildren = computed(() => {
  const children = props.node.children || []
  const q = (props.filterQuery || '').trim().toLowerCase()
  if (!q) return children
  return children.filter((c) => matchesQuery(c, q))
})

function onClick(): void {
  if (props.node.kind === 'dir') emit('toggle', props.node)
  else emit('openFile', props.node.path)
}
</script>

<template>
  <li
    class="tree-row" :data-path="node.path" draggable="true"
    :class="{ active, dir: node.kind === 'dir' }"
    :style="{ paddingLeft: `${pad}px` }"
    role="treeitem"
    :aria-expanded="node.kind === 'dir' ? open : undefined"
    @click.stop="onClick"
    @dblclick.stop="previewTabs.delete(ideDockStore.fileTabId(node.path))"
  >
    <span
      class="chev"
      :class="node.kind === 'dir' ? (open ? 'open' : 'closed') : 'leaf'"
      aria-hidden="true"
    />
    <span class="icon" :class="iconClass" aria-hidden="true" />
    <span class="label">{{ node.name }}</span>
    <span v-if="issues?.length" class="issue-count" :class="'severity-' + worst"
      :title="severityLabels[worst] + ' · 共 ' + issues.length + ' 项'">{{ issues.length }}</span>
  </li>
  <template v-if="node.kind === 'dir' && open && visibleChildren.length">
    <WorkspaceTreeNode
      v-for="child in visibleChildren"
      :key="child.path"
      :node="child"
      :depth="depth + 1"
      :expanded="expanded"
      :active-path="activePath"
      :filter-query="filterQuery"
      @toggle="emit('toggle', $event)"
      @open-file="emit('openFile', $event)"
    />
  </template>
</template>

<style scoped>
.issue-count { margin-left:auto; padding:0 6px; font-weight:600 }
.severity-1 { color:#ff8585 }
.severity-2 { color:#ecc46a }
</style>

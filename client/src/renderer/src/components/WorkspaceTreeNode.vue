<script setup lang="ts">
import { computed } from 'vue'
import type { WorkspaceTreeNode } from '../../../shared/ipc'

defineOptions({ name: 'WorkspaceTreeNode' })

const props = defineProps<{
  node: WorkspaceTreeNode
  depth: number
  expanded: Record<string, boolean>
  activePath?: string | null
}>()

const emit = defineEmits<{
  toggle: [node: WorkspaceTreeNode]
  openFile: [path: string]
}>()

const open = computed(() => props.node.kind === 'dir' && !!props.expanded[props.node.path])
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

function onClick(): void {
  if (props.node.kind === 'dir') emit('toggle', props.node)
  else emit('openFile', props.node.path)
}
</script>

<template>
  <li
    class="tree-row"
    :class="{ active, dir: node.kind === 'dir' }"
    :style="{ paddingLeft: `${pad}px` }"
    role="treeitem"
    :aria-expanded="node.kind === 'dir' ? open : undefined"
    @click.stop="onClick"
  >
    <span
      class="chev"
      :class="node.kind === 'dir' ? (open ? 'open' : 'closed') : 'leaf'"
      aria-hidden="true"
    />
    <span class="icon" :class="iconClass" aria-hidden="true" />
    <span class="label">{{ node.name }}</span>
  </li>
  <template v-if="node.kind === 'dir' && open && node.children?.length">
    <WorkspaceTreeNode
      v-for="child in node.children"
      :key="child.path"
      :node="child"
      :depth="depth + 1"
      :expanded="expanded"
      :active-path="activePath"
      @toggle="emit('toggle', $event)"
      @open-file="emit('openFile', $event)"
    />
  </template>
</template>

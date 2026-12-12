<script setup lang="ts">
import { Splitpanes, Pane } from 'splitpanes'
import DockLeafView from './DockLeaf.vue'
import { ideDockStore, type DockNode } from '../../stores/ideDock'

defineOptions({ name: 'DockTree' })

const props = defineProps<{
  node: DockNode
  /** Leaf id that hosts panel toggle + window controls in its tab row. */
  chromeHostLeafId?: string | null
}>()

function onResized(panes: { size: number }[]): void {
  if (props.node.type !== 'split') return
  ideDockStore.setSplitSizes(
    props.node.id,
    panes.map((p) => p.size)
  )
}
</script>

<template>
  <DockLeafView
    v-if="node.type === 'leaf'"
    :leaf="(node as import('../../stores/ideDock').DockLeaf)"
    :chrome-host="chromeHostLeafId === node.id"
  />
  <Splitpanes
    v-else
    class="dock-split"
    :horizontal="node.direction === 'horizontal'"
    @resized="onResized"
  >
    <Pane
      v-for="(child, i) in node.children"
      :key="child.id"
      :size="node.sizes[i] ?? 100 / node.children.length"
      :min-size="12"
    >
      <DockTree :node="(child as DockNode)" :chrome-host-leaf-id="chromeHostLeafId" />
    </Pane>
  </Splitpanes>
</template>

<style scoped>
.dock-split {
  height: 100%;
  width: 100%;
}
</style>

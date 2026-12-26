<script setup lang="ts">
import { Splitpanes, Pane } from 'splitpanes'
import DockLeafView from './DockLeaf.vue'
import { ideDockStore, type DockNode } from '../../stores/ideDock'
import {
  paneSizesFromSplitpanesEvent,
  type SplitpanesResizePayload
} from '../../utils/splitpanesEvent'

defineOptions({ name: 'DockTree' })

const props = defineProps<{
  node: DockNode
  /** Leaf id that hosts panel toggle + window controls in its tab row. */
  chromeHostLeafId?: string | null
}>()

function onResized(payload: SplitpanesResizePayload): void {
  if (props.node.type !== 'split') return
  const sizes = paneSizesFromSplitpanesEvent(payload)
  if (!sizes.length) return
  ideDockStore.setSplitSizes(props.node.id, sizes)
}
</script>

<template>
  <DockLeafView
    v-if="node.type === 'leaf'"
    :leaf="(node as import('../../stores/ideDock').DockLeaf)"
    :chrome-host="chromeHostLeafId === node.id"
  />
  <Splitpanes
    :key="node.id"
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

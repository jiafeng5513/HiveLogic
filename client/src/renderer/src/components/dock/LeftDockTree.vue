<script setup lang="ts">
import { Splitpanes, Pane } from 'splitpanes'
import LeftDockLeafView from './LeftDockLeaf.vue'
import { leftDockStore, type LeftDockNode } from '../../stores/leftDock'
import {
  paneSizesFromSplitpanesEvent,
  type SplitpanesResizePayload
} from '../../utils/splitpanesEvent'

defineOptions({ name: 'LeftDockTree' })

const props = defineProps<{
  node: LeftDockNode
}>()

function onResized(payload: SplitpanesResizePayload): void {
  if (props.node.type !== 'split') return
  const sizes = paneSizesFromSplitpanesEvent(payload)
  if (!sizes.length) return
  leftDockStore.setSplitSizes(props.node.id, sizes)
}
</script>

<template>
  <LeftDockLeafView
    v-if="node.type === 'leaf'"
    :leaf="(node as import('../../stores/leftDock').LeftDockLeaf)"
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
      <LeftDockTree :node="(child as LeftDockNode)" />
    </Pane>
  </Splitpanes>
</template>

<style scoped>
.dock-split {
  height: 100%;
  width: 100%;
}
</style>

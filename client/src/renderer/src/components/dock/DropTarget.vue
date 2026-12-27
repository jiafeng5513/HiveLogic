<script setup lang="ts">
import { dropAt, transfer, type Zone } from './placement'
defineProps<{ zone: Zone }>()
function acceptMove(event: DragEvent) {
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
}
const labels = { main: '移至主标签页', right: '移至右栏', bottom: '移至底部' }
</script>

<template>
  <div v-if="transfer?.to === zone" class="dock-target" :class="zone"
    @dragover.stop.prevent="acceptMove" @drop.prevent.stop="dropAt(zone)">{{ labels[zone] }}</div>
</template>

<style scoped>
.dock-target { position: absolute; z-index: 50; inset-inline: 4px; display: grid; place-items: center;
  background: color-mix(in srgb, var(--accent) 22%, var(--bg-panel)); color: var(--text-strong);
  border: 1px dashed var(--accent); border-radius: 5px; font-size: 13px; -webkit-app-region: no-drag }
.main { top: 0; bottom: 0; z-index: 1000; align-items: start; padding-top: var(--topbar-h);
  background: color-mix(in srgb, var(--accent) 22%, transparent) }
.bottom { bottom: 0; height: 52px }
.right { right: 0; left: auto; top: 0; bottom: 0; width: 20% }
</style>

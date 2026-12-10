import { ref } from 'vue'
import type { DropPosition } from '../../stores/ideDock'

/** Shared drop-zone highlight so it never sticks on a leaf after drag ends. */
export const dockDropHighlight = ref<{ leafId: string; position: DropPosition } | null>(null)

let listening = false

function clear(): void {
  dockDropHighlight.value = null
}

function onGlobalDragEnd(): void {
  clear()
}

/** Install once — clears blue drop ghost on drag cancel / drop anywhere. */
export function ensureDockDragCleanup(): void {
  if (listening || typeof document === 'undefined') return
  listening = true
  document.addEventListener('dragend', onGlobalDragEnd, true)
  document.addEventListener('drop', onGlobalDragEnd, true)
  window.addEventListener('blur', clear)
}

export function setDockDropHighlight(leafId: string, position: DropPosition): void {
  ensureDockDragCleanup()
  const cur = dockDropHighlight.value
  if (cur?.leafId === leafId && cur.position === position) return
  dockDropHighlight.value = { leafId, position }
}

export function clearDockDropHighlight(): void {
  clear()
}

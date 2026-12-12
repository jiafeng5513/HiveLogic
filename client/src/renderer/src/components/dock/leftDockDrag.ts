import { ref } from 'vue'
import type { LeftDropPosition } from '../../stores/leftDock'

/** Shared drop-zone highlight for the left dock. */
export const leftDockDropHighlight = ref<{
  leafId: string
  position: LeftDropPosition
} | null>(null)

let listening = false

function clear(): void {
  leftDockDropHighlight.value = null
}

function onGlobalDragEnd(): void {
  clear()
}

export function ensureLeftDockDragCleanup(): void {
  if (listening || typeof document === 'undefined') return
  listening = true
  document.addEventListener('dragend', onGlobalDragEnd, true)
  document.addEventListener('drop', onGlobalDragEnd, true)
  window.addEventListener('blur', clear)
}

export function setLeftDockDropHighlight(leafId: string, position: LeftDropPosition): void {
  ensureLeftDockDragCleanup()
  const cur = leftDockDropHighlight.value
  if (cur?.leafId === leafId && cur.position === position) return
  leftDockDropHighlight.value = { leafId, position }
}

export function clearLeftDockDropHighlight(): void {
  clear()
}

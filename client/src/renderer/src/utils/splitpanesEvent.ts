/**
 * splitpanes 4.x emits `{ panes: [{ size, min, max }, ...] }` on resize/resized.
 * Older call sites treated the payload as a bare array; `.map` then threw and
 * aborted splitpanes' mouseup cleanup (cursor stuck on row/col-resize).
 */
export type SplitpanesPaneSize = { size: number; min?: number; max?: number }

export type SplitpanesResizePayload =
  | SplitpanesPaneSize[]
  | { panes?: SplitpanesPaneSize[] }
  | null
  | undefined

export function paneSizesFromSplitpanesEvent(payload: SplitpanesResizePayload): number[] {
  const list = Array.isArray(payload) ? payload : payload?.panes
  if (!Array.isArray(list) || list.length === 0) return []
  return list.map((p) => Number(p.size))
}

import { GRID_SHAPES, type GridLayout } from '@tradecanvas/chart/widget'
import { requestWorkspaceUiPersist } from './workspaceUiPersist'

const MIN_TRACK_PX = 80
const HANDLE_HIT_PX = 8
const GRID_GAP_PX = 1
const STORAGE_PREFIX = 'hivelogic:grid-tracks:'

export type GridTracks = {
  cols: number[]
  rows: number[]
}

type DragState = {
  axis: 'col' | 'row'
  index: number
  startPos: number
  startFr: number[]
}

function storageKey(tabId: string, layout: string): string {
  return `${STORAGE_PREFIX}${tabId}:${layout}`
}

const tracksByKey = new Map<string, GridTracks>()

export function exportGridTracks(): Record<string, GridTracks> {
  return Object.fromEntries(tracksByKey)
}

export function hydrateGridTracks(data: Record<string, GridTracks> | undefined): void {
  tracksByKey.clear()
  if (!data) return
  for (const [key, value] of Object.entries(data)) {
    if (!value || !Array.isArray(value.cols) || !Array.isArray(value.rows)) continue
    tracksByKey.set(key, { cols: [...value.cols], rows: [...value.rows] })
  }
}

function equalFr(count: number): number[] {
  return Array.from({ length: count }, () => 1)
}

function normalizeFr(values: number[], count: number): number[] {
  if (!Array.isArray(values) || values.length !== count) return equalFr(count)
  const next = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 1))
  const sum = next.reduce((a, b) => a + b, 0)
  if (sum <= 0) return equalFr(count)
  return next
}

export function loadGridTracks(tabId: string, layout: GridLayout): GridTracks {
  const shape = GRID_SHAPES[layout]
  const fallback: GridTracks = {
    cols: equalFr(shape.cols),
    rows: equalFr(shape.rows)
  }
  const key = storageKey(tabId, layout)
  const mem = tracksByKey.get(key)
  if (mem) {
    return {
      cols: normalizeFr(mem.cols, shape.cols),
      rows: normalizeFr(mem.rows, shape.rows)
    }
  }
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<GridTracks>
    const migrated: GridTracks = {
      cols: normalizeFr(parsed.cols ?? [], shape.cols),
      rows: normalizeFr(parsed.rows ?? [], shape.rows)
    }
    tracksByKey.set(key, migrated)
    localStorage.removeItem(key)
    requestWorkspaceUiPersist()
    return migrated
  } catch {
    return fallback
  }
}

export function saveGridTracks(tabId: string, layout: GridLayout, tracks: GridTracks): void {
  tracksByKey.set(storageKey(tabId, layout), {
    cols: [...tracks.cols],
    rows: [...tracks.rows]
  })
  requestWorkspaceUiPersist()
}

export function applyGridTracks(cellsEl: HTMLElement, tracks: GridTracks): void {
  cellsEl.style.gridTemplateColumns = tracks.cols.map((f) => `minmax(0, ${f}fr)`).join(' ')
  cellsEl.style.gridTemplateRows = tracks.rows.map((f) => `minmax(0, ${f}fr)`).join(' ')
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0)
}

function parseGridLine(value: string, fallback: number): number {
  if (value.startsWith('span')) {
    const span = Number.parseInt(value.slice(4).trim(), 10)
    return fallback + (Number.isFinite(span) ? span : 1)
  }
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) ? n : fallback
}

function cellColumnRange(cell: HTMLElement): { start: number; end: number } {
  const style = getComputedStyle(cell)
  const start = parseGridLine(style.gridColumnStart, 1)
  const end = parseGridLine(style.gridColumnEnd, start + 1)
  return { start, end: Math.max(end, start + 1) }
}

function cellRowRange(cell: HTMLElement): { start: number; end: number } {
  const style = getComputedStyle(cell)
  const start = parseGridLine(style.gridRowStart, 1)
  const end = parseGridLine(style.gridRowEnd, start + 1)
  return { start, end: Math.max(end, start + 1) }
}

/**
 * Measure the gap center after track `index` from real cell boxes
 * (survives zoom / subpixel / TC layout), relative to cellsEl's border box.
 */
function measuredBoundary(
  cellsEl: HTMLElement,
  axis: 'col' | 'row',
  index: number
): number | null {
  const parent = cellsEl.getBoundingClientRect()
  const cells = cellsEl.querySelectorAll('.tcw-grid-cell')
  // Grid lines are 1-based; boundary after track `index` is line `index + 2`.
  const line = index + 2
  let beforeEdge: number | null = null
  let afterEdge: number | null = null

  for (const node of cells) {
    const cell = node as HTMLElement
    const range = axis === 'col' ? cellColumnRange(cell) : cellRowRange(cell)
    const rect = cell.getBoundingClientRect()
    if (range.end === line) {
      const edge = axis === 'col' ? rect.right : rect.bottom
      beforeEdge = beforeEdge === null ? edge : Math.max(beforeEdge, edge)
    }
    if (range.start === line) {
      const edge = axis === 'col' ? rect.left : rect.top
      afterEdge = afterEdge === null ? edge : Math.min(afterEdge, edge)
    }
  }

  if (beforeEdge === null && afterEdge === null) return null
  const origin = axis === 'col' ? parent.left : parent.top
  if (beforeEdge !== null && afterEdge !== null) {
    return (beforeEdge + afterEdge) / 2 - origin
  }
  if (beforeEdge !== null) return beforeEdge + GRID_GAP_PX / 2 - origin
  return (afterEdge as number) - GRID_GAP_PX / 2 - origin
}

export type GridTrackController = {
  sync: (layout: GridLayout) => void
  /** Re-measure handle positions after zoom / pane resize (keeps fr). */
  relayout: () => void
  destroy: () => void
}

/**
 * Overlay splitters on `.tcw-grid-cells` so users can drag column/row tracks.
 * Call `sync` after TC `setLayout` / `applyShape` (which resets equal fr).
 */
export function createGridTrackController(options: {
  getCellsEl: () => HTMLElement | null
  tabId: string
  onTracksApplied?: () => void
}): GridTrackController {
  let layout: GridLayout = '1x1'
  let tracks: GridTracks = { cols: [1], rows: [1] }
  let layer: HTMLDivElement | null = null
  let drag: DragState | null = null
  let unbindDrag: (() => void) | null = null
  let resizeObserver: ResizeObserver | null = null
  let observedEl: HTMLElement | null = null
  let relayoutTimer: number | undefined

  function teardownObserver(): void {
    resizeObserver?.disconnect()
    resizeObserver = null
    observedEl = null
    window.removeEventListener('resize', scheduleRelayout)
    window.visualViewport?.removeEventListener('resize', scheduleRelayout)
    window.visualViewport?.removeEventListener('scroll', scheduleRelayout)
  }

  function scheduleRelayout(): void {
    if (drag) return
    if (relayoutTimer !== undefined) window.clearTimeout(relayoutTimer)
    relayoutTimer = window.setTimeout(() => {
      relayoutTimer = undefined
      repositionHandles()
    }, 16)
  }

  function ensureObserver(cellsEl: HTMLElement): void {
    if (observedEl === cellsEl && resizeObserver) return
    teardownObserver()
    observedEl = cellsEl
    resizeObserver = new ResizeObserver(() => scheduleRelayout())
    resizeObserver.observe(cellsEl)
    window.addEventListener('resize', scheduleRelayout)
    window.visualViewport?.addEventListener('resize', scheduleRelayout)
    window.visualViewport?.addEventListener('scroll', scheduleRelayout)
  }

  function clearHandles(): void {
    unbindDrag?.()
    unbindDrag = null
    drag = null
    layer?.remove()
    layer = null
  }

  function persist(): void {
    saveGridTracks(options.tabId, layout, tracks)
  }

  function placeHandle(handle: HTMLElement, axis: 'col' | 'row', index: number): void {
    const cellsEl = options.getCellsEl()
    if (!cellsEl) return
    const offset = measuredBoundary(cellsEl, axis, index)
    if (offset === null) return
    if (axis === 'col') {
      handle.style.left = `${Math.round(offset - HANDLE_HIT_PX / 2)}px`
      handle.style.top = '0'
    } else {
      handle.style.top = `${Math.round(offset - HANDLE_HIT_PX / 2)}px`
      handle.style.left = '0'
    }
  }

  function repositionHandles(): void {
    if (!layer || drag) return
    const cellsEl = options.getCellsEl()
    if (!cellsEl) return
    for (const node of layer.querySelectorAll('.hl-grid-splitter')) {
      const handle = node as HTMLElement
      const axis = handle.dataset.axis === 'row' ? 'row' : 'col'
      const index = Number(handle.dataset.index)
      if (!Number.isInteger(index)) continue
      placeHandle(handle, axis, index)
    }
  }

  function paintHandles(): void {
    if (drag) {
      repositionHandles()
      return
    }

    const cellsEl = options.getCellsEl()
    if (!cellsEl) return

    layer?.remove()
    layer = null

    const shape = GRID_SHAPES[layout]
    if (shape.cols <= 1 && shape.rows <= 1) return

    if (getComputedStyle(cellsEl).position === 'static') {
      cellsEl.style.position = 'relative'
    }

    layer = document.createElement('div')
    layer.className = 'hl-grid-splitters'
    layer.setAttribute('aria-hidden', 'true')

    for (let i = 0; i < shape.cols - 1; i++) {
      const handle = document.createElement('div')
      handle.className = 'hl-grid-splitter hl-grid-splitter--col'
      handle.dataset.axis = 'col'
      handle.dataset.index = String(i)
      placeHandle(handle, 'col', i)
      layer.appendChild(handle)
    }

    for (let i = 0; i < shape.rows - 1; i++) {
      const handle = document.createElement('div')
      handle.className = 'hl-grid-splitter hl-grid-splitter--row'
      handle.dataset.axis = 'row'
      handle.dataset.index = String(i)
      placeHandle(handle, 'row', i)
      layer.appendChild(handle)
    }

    layer.addEventListener('pointerdown', onPointerDown)
    cellsEl.appendChild(layer)
    ensureObserver(cellsEl)
  }

  function applyAndNotify(): void {
    const cellsEl = options.getCellsEl()
    if (!cellsEl) return
    applyGridTracks(cellsEl, tracks)
    // Measure after the browser applies the new template.
    requestAnimationFrame(() => {
      paintHandles()
      options.onTracksApplied?.()
    })
  }

  function transferFr(axis: 'col' | 'row', index: number, deltaPx: number): void {
    const cellsEl = options.getCellsEl()
    if (!cellsEl || !drag) return

    const frs = [...drag.startFr]
    const size = axis === 'col' ? cellsEl.clientWidth : cellsEl.clientHeight
    const count = frs.length
    const usable = Math.max(1, size - GRID_GAP_PX * Math.max(0, count - 1))
    const totalFr = sum(frs)
    if (totalFr <= 0) return

    const pxPerFr = usable / totalFr
    const minFr = MIN_TRACK_PX / pxPerFr
    let deltaFr = deltaPx / pxPerFr

    const left = frs[index]
    const right = frs[index + 1]
    if (left === undefined || right === undefined) return

    if (left + deltaFr < minFr) deltaFr = minFr - left
    if (right - deltaFr < minFr) deltaFr = right - minFr

    frs[index] = left + deltaFr
    frs[index + 1] = right - deltaFr

    if (axis === 'col') tracks = { ...tracks, cols: frs }
    else tracks = { ...tracks, rows: frs }

    applyGridTracks(cellsEl, tracks)

    if (layer) {
      const handle = layer.querySelector(
        `[data-axis="${axis}"][data-index="${index}"]`
      ) as HTMLElement | null
      if (handle) {
        // Prefer live measurement; fall back to cursor-follow during the same frame.
        requestAnimationFrame(() => {
          const measured = measuredBoundary(cellsEl, axis, index)
          if (measured === null) return
          if (axis === 'col') handle.style.left = `${Math.round(measured - HANDLE_HIT_PX / 2)}px`
          else handle.style.top = `${Math.round(measured - HANDLE_HIT_PX / 2)}px`
        })
      }
    }
  }

  function onPointerDown(event: PointerEvent): void {
    const target = event.target as HTMLElement | null
    if (!target?.classList.contains('hl-grid-splitter')) return
    const axis = target.dataset.axis === 'row' ? 'row' : 'col'
    const index = Number(target.dataset.index)
    if (!Number.isInteger(index) || index < 0) return

    event.preventDefault()
    event.stopPropagation()

    drag = {
      axis,
      index,
      startPos: axis === 'col' ? event.clientX : event.clientY,
      startFr: axis === 'col' ? [...tracks.cols] : [...tracks.rows]
    }

    target.classList.add('is-dragging')
    target.setPointerCapture(event.pointerId)

    const onMove = (e: PointerEvent): void => {
      if (!drag) return
      const pos = drag.axis === 'col' ? e.clientX : e.clientY
      transferFr(drag.axis, drag.index, pos - drag.startPos)
    }

    const onUp = (e: PointerEvent): void => {
      target.releasePointerCapture(e.pointerId)
      target.classList.remove('is-dragging')
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      unbindDrag = null
      drag = null
      persist()
      paintHandles()
      window.dispatchEvent(new Event('resize'))
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    unbindDrag = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }

  function sync(nextLayout: GridLayout): void {
    layout = nextLayout
    tracks = loadGridTracks(options.tabId, nextLayout)
    requestAnimationFrame(() => applyAndNotify())
  }

  function relayout(): void {
    scheduleRelayout()
  }

  function destroy(): void {
    if (relayoutTimer !== undefined) window.clearTimeout(relayoutTimer)
    teardownObserver()
    clearHandles()
  }

  return { sync, relayout, destroy }
}

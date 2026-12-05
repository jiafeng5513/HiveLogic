import { GRID_SHAPES, type GridLayout } from '@tradecanvas/chart/widget'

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
  try {
    const raw = localStorage.getItem(storageKey(tabId, layout))
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<GridTracks>
    return {
      cols: normalizeFr(parsed.cols ?? [], shape.cols),
      rows: normalizeFr(parsed.rows ?? [], shape.rows)
    }
  } catch {
    return fallback
  }
}

export function saveGridTracks(tabId: string, layout: GridLayout, tracks: GridTracks): void {
  try {
    localStorage.setItem(storageKey(tabId, layout), JSON.stringify(tracks))
  } catch {
    // ignore quota / private mode
  }
}

export function applyGridTracks(cellsEl: HTMLElement, tracks: GridTracks): void {
  cellsEl.style.gridTemplateColumns = tracks.cols.map((f) => `minmax(0, ${f}fr)`).join(' ')
  cellsEl.style.gridTemplateRows = tracks.rows.map((f) => `minmax(0, ${f}fr)`).join(' ')
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0)
}

/** Pixel offset of the boundary after track `index` (gap center). */
function boundaryOffset(frs: number[], index: number, totalSize: number, gap: number): number {
  const totalFr = sum(frs)
  if (totalFr <= 0) return 0
  const usable = Math.max(0, totalSize - gap * Math.max(0, frs.length - 1))
  let offset = 0
  for (let i = 0; i <= index; i++) {
    offset += (frs[i] / totalFr) * usable
    if (i < index) offset += gap
  }
  return offset + gap / 2
}

export type GridTrackController = {
  sync: (layout: GridLayout) => void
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

  function paintHandles(): void {
    const cellsEl = options.getCellsEl()
    if (!cellsEl) return
    clearHandles()

    const shape = GRID_SHAPES[layout]
    if (shape.cols <= 1 && shape.rows <= 1) return

    cellsEl.style.position = cellsEl.style.position || 'relative'

    layer = document.createElement('div')
    layer.className = 'hl-grid-splitters'
    layer.setAttribute('aria-hidden', 'true')

    const width = cellsEl.clientWidth
    const height = cellsEl.clientHeight

    for (let i = 0; i < shape.cols - 1; i++) {
      const handle = document.createElement('div')
      handle.className = 'hl-grid-splitter hl-grid-splitter--col'
      handle.dataset.axis = 'col'
      handle.dataset.index = String(i)
      const left = boundaryOffset(tracks.cols, i, width, GRID_GAP_PX)
      handle.style.left = `${Math.round(left - HANDLE_HIT_PX / 2)}px`
      layer.appendChild(handle)
    }

    for (let i = 0; i < shape.rows - 1; i++) {
      const handle = document.createElement('div')
      handle.className = 'hl-grid-splitter hl-grid-splitter--row'
      handle.dataset.axis = 'row'
      handle.dataset.index = String(i)
      const top = boundaryOffset(tracks.rows, i, height, GRID_GAP_PX)
      handle.style.top = `${Math.round(top - HANDLE_HIT_PX / 2)}px`
      layer.appendChild(handle)
    }

    layer.addEventListener('pointerdown', onPointerDown)
    cellsEl.appendChild(layer)
  }

  function applyAndNotify(): void {
    const cellsEl = options.getCellsEl()
    if (!cellsEl) return
    applyGridTracks(cellsEl, tracks)
    paintHandles()
    options.onTracksApplied?.()
  }

  function transferFr(axis: 'col' | 'row', index: number, deltaPx: number): void {
    const cellsEl = options.getCellsEl()
    if (!cellsEl || !drag) return

    const frs = axis === 'col' ? [...drag.startFr] : [...drag.startFr]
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
    // Keep handle under cursor during drag without full rebuild flicker.
    if (layer) {
      const handle = layer.querySelector(
        `[data-axis="${axis}"][data-index="${index}"]`
      ) as HTMLElement | null
      if (handle) {
        if (axis === 'col') {
          const leftPx = boundaryOffset(tracks.cols, index, cellsEl.clientWidth, GRID_GAP_PX)
          handle.style.left = `${Math.round(leftPx - HANDLE_HIT_PX / 2)}px`
        } else {
          const topPx = boundaryOffset(tracks.rows, index, cellsEl.clientHeight, GRID_GAP_PX)
          handle.style.top = `${Math.round(topPx - HANDLE_HIT_PX / 2)}px`
        }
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

  function destroy(): void {
    clearHandles()
  }

  return { sync, destroy }
}

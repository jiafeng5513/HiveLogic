import type { FrameScale } from '@tradecanvas/chart'
import type { LessonBar } from '../../../shared/courses'

import type { Anchor, Drawing } from '../../../shared/lessonDrawings'
export * from '../../../shared/lessonDrawings'
export const snaps = { nearest: '最近四价', free: '自由', open: '开', high: '高', low: '低', close: '收' }
export type Snap = keyof typeof snaps
export type Point = { x: number; y: number }
const fields = ['open', 'high', 'low', 'close'] as const

// A drawing belongs to the available bars only. Never use an extrapolated time
// as an anchor, even when the user clicks to the right of the last candle.
export function snapAnchor(bars: LessonBar[], scale: FrameScale, p: Point, mode: Snap): Anchor | undefined {
  const index = Math.max(0, Math.min(bars.length - 1, scale.xToIndex(p.x)))
  const bar = bars[index]
  if (!bar) return
  if (mode === 'free') return { time: bar.time, price: scale.yToPrice(p.y) }
  const distance = (field: typeof fields[number]) => Math.abs(scale.priceToY(bar[field]) - p.y)
  const snap = mode === 'nearest' ? fields.reduce((a, b) => distance(a) <= distance(b) ? a : b) : mode
  return { time: bar.time, price: bar[snap], snap }
}

export function describePoint(p: Anchor) {
  const stamp = new Date(p.time).toISOString().slice(0, 19).replace('T', ' ')
  return `${stamp} UTC · ${snaps[p.snap ?? 'free']} ${p.price}`
}

// Keep the measured candle visible when a label would overlap the price axis.
export function measurementLabelX(left: number, right: number, anchor: number, width: number) {
  const gap = 16
  if (anchor + gap + width <= right) return anchor + gap
  if (anchor - gap - width >= left) return anchor - gap - width
  // Neither side fits. Pin to the edge with more room.
  return anchor - left >= right - anchor ? left : right - width
}

export function measurement([a, b]: Anchor[], index: Map<number, number>) {
  const gap = Math.abs(index.get(a.time)! - index.get(b.time)!)
  const difference = b.price - a.price
  const percent = a.price === 0 ? '' : ` · ${(100 * difference / a.price).toFixed(2)}%`
  return `${gap} 根 · 价差 ${Number(difference.toPrecision(10))}${percent}`
}

// Use actual candle positions across gaps. Extrapolate only on regular samples.
export function compareLine(item: Drawing, bars: LessonBar[], time: number) {
  if (!['horizontal', 'segment', 'ray', 'channel'].includes(item.kind)) return
  const [a, b] = item.points
  if (!b) return { slope: 0, value: a.price }
  const i = bars.findIndex(row => row.time === a.time), j = bars.findIndex(row => row.time === b.time)
  if (i < 0 || j < 0 || i === j) return
  let target = bars.findIndex(row => row.time === time)
  if (target < 0) {
    const step = bars[1].time - bars[0].time
    if (!bars.every((bar, n) => bar.time === bars[0].time + n * step)) return
    target = (time - bars[0].time) / step
    if (!Number.isInteger(target)) return
  }
  const slope = (b.price - a.price) / (j - i)
  return { slope, value: a.price + slope * (target - i) }
}

// Preserve geometry across session gaps. Moving a whole drawing releases its
// field constraints; moving one handle snaps that handle to a field again.
export function translate(points: Anchor[], bars: LessonBar[], index: Map<number, number>, steps: number, delta: number) {
  const ids = points.map(p => index.get(p.time)!)
  const shift = Math.max(-Math.min(...ids), Math.min(steps, bars.length - 1 - Math.max(...ids)))
  if (!shift && !delta) return points
  return points.map((p, i) => ({ time: bars[ids[i] + shift].time, price: p.price + delta }))
}

export function drawingHistory() {
  let items: Drawing[] = []
  const past: Drawing[][] = [], future: Drawing[][] = []
  return {
    get items() { return items },
    get canUndo() { return !!past.length },
    get canRedo() { return !!future.length },
    restore(next: Drawing[]) { items = next; past.length = future.length = 0 },
    commit(next: Drawing[]) {
      if (past.length >= 100) past.shift()
      past.push(items)
      items = next
      future.length = 0
    },
    undo() { if (past.length) { future.push(items); items = past.pop()! } },
    redo() { if (future.length) { past.push(items); items = future.pop()! } }
  }
}

import { overlayScale, type ChartPlugin } from '@tradecanvas/chart'
import { normalizeBarTime } from '../python/seriesCache'

export const STUDY_FILL_MARKERS_ID = 'study-fill-markers'
export const STUDY_FILL_AXIS_ID = 'study-fill-axis'

export type StudyFillMark = {
  time: number
  price: number
  side: 'buy' | 'sell'
  color?: string
  label?: string
}

export type FillSideArrow = {
  tipX: number
  y: number
  /** `left` sits on the candle's right and points left; `right` is the opposite. */
  dir: 'left' | 'right'
  size: number
}

export type FillSideHit = {
  price: number
  y: number
  left: number
  right: number
  top: number
  bottom: number
  side: 'buy' | 'sell'
  color: string
}

export type FillSnap = {
  price: number
  label: string
  color: string
}

type FillMarkerPlugin = ChartPlugin & {
  marks: StudyFillMark[]
  hits: FillSideHit[]
  snap?: FillSnap
  axis: ChartPlugin
}

const BUY = '#1fa874'
const SELL = '#e8505b'

/** Place a side arrow in the gap beside the candle, pointing at the fill price. */
export function placeFillSideArrow(
  candleX: number,
  barWidth: number,
  priceY: number,
  size: number,
  gap: number,
  left: number,
  right: number
): FillSideArrow {
  const half = Math.max(2, barWidth / 2)
  const length = size * 1.55
  const rightTip = candleX + half + gap
  if (rightTip + length <= right - 1) {
    return { tipX: rightTip, y: priceY, dir: 'left', size }
  }
  return { tipX: Math.max(left + 1, candleX - half - gap), y: priceY, dir: 'right', size }
}

/** Place the triangle outside the candle so the body stays readable. */
export function placeFillArrow(
  side: 'buy' | 'sell',
  highY: number,
  lowY: number,
  size: number,
  gap: number,
  top: number,
  bottom: number
): number {
  const candleTop = Math.min(highY, lowY)
  const candleBottom = Math.max(highY, lowY)
  if (side === 'buy') {
    const tip = candleBottom + gap
    return Math.min(tip, bottom - size - 1)
  }
  const tip = candleTop - gap
  return Math.max(tip, top + size + 1)
}

export function fillSideHit(
  arrow: FillSideArrow,
  price: number,
  side: 'buy' | 'sell',
  color: string
): FillSideHit {
  const length = arrow.size * 1.55
  const pad = 6
  const left = arrow.dir === 'left' ? arrow.tipX : arrow.tipX - length
  const right = arrow.dir === 'left' ? arrow.tipX + length : arrow.tipX
  const half = arrow.size * 0.48
  return {
    price,
    y: arrow.y,
    left: left - pad,
    right: right + pad,
    top: arrow.y - half - pad,
    bottom: arrow.y + half + pad,
    side,
    color
  }
}

export function hitFillSideArrow(
  hits: readonly FillSideHit[],
  point: { x: number; y: number }
): FillSideHit | undefined {
  let best: FillSideHit | undefined
  let bestDist = Infinity
  for (const hit of hits) {
    if (point.x < hit.left || point.x > hit.right || point.y < hit.top || point.y > hit.bottom) continue
    const dist = Math.abs(point.y - hit.y)
    if (dist < bestDist) {
      best = hit
      bestDist = dist
    }
  }
  return best
}

function paintSideArrow(
  ctx: CanvasRenderingContext2D,
  arrow: FillSideArrow,
  color: string
) {
  const { tipX, y, dir, size } = arrow
  const sign = dir === 'left' ? 1 : -1
  const head = size * 0.72
  const shaft = size * 0.83
  const headHalf = size * 0.48
  const shaftHalf = size * 0.18
  const neck = tipX + sign * head
  const tail = neck + sign * shaft
  ctx.beginPath()
  ctx.moveTo(tipX, y)
  ctx.lineTo(neck, y - headHalf)
  ctx.lineTo(neck, y - shaftHalf)
  ctx.lineTo(tail, y - shaftHalf)
  ctx.lineTo(tail, y + shaftHalf)
  ctx.lineTo(neck, y + shaftHalf)
  ctx.lineTo(neck, y + headHalf)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.lineWidth = 1.2
  ctx.strokeStyle = 'rgba(255,255,255,0.92)'
  ctx.stroke()
}

function paintTriangle(
  ctx: CanvasRenderingContext2D,
  x: number,
  tipY: number,
  size: number,
  side: 'buy' | 'sell',
  color: string
) {
  const base = side === 'buy' ? tipY + size : tipY - size
  const half = size * 0.62
  ctx.beginPath()
  ctx.moveTo(x, tipY)
  ctx.lineTo(x - half, base)
  ctx.lineTo(x + half, base)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.lineWidth = 1.25
  ctx.strokeStyle = 'rgba(255,255,255,0.92)'
  ctx.stroke()
}

function paintLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  left: number,
  right: number
) {
  ctx.font = 'bold 11px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const w = ctx.measureText(text).width + 10
  const h = 16
  const boxLeft = Math.max(left, Math.min(x - w / 2, right - w))
  ctx.fillStyle = color
  ctx.fillRect(boxLeft, y - h / 2, w, h)
  ctx.fillStyle = '#fff'
  ctx.fillText(text, boxLeft + w / 2, y)
}

export function studyFillMarkers(marks: readonly StudyFillMark[]): FillMarkerPlugin {
  const snapshot = marks.map(mark => ({ ...mark, time: normalizeBarTime(mark.time) }))
  const hits: FillSideHit[] = []
  const plugin: ChartPlugin = {
    kind: 'overlay',
    plugin: {
      descriptor: { id: STUDY_FILL_MARKERS_ID, name: '回测成交' },
      render(ctx, frame) {
        hits.length = 0
        if (!snapshot.length) return
        const scale = overlayScale(frame)
        const rect = frame.viewport.chartRect
        const bars = new Map<number, { index: number; high: number; low: number }>()
        for (let i = 0; i < frame.data.length; i++) {
          const bar = frame.data[i]
          bars.set(normalizeBarTime(bar.time), { index: i, high: bar.high, low: bar.low })
        }
        const gap = 3
        const triangleGap = 5
        const left = rect.x + 2
        const right = rect.x + rect.width - 2
        const top = rect.y + 2
        const bottom = rect.y + rect.height - 2
        ctx.save()
        ctx.beginPath()
        ctx.rect(rect.x, rect.y, rect.width, rect.height)
        ctx.clip()
        for (const mark of snapshot) {
          const bar = bars.get(mark.time)
          if (!bar) continue
          const x = scale.indexToX(bar.index)
          const neighbor = bar.index + 1 < frame.data.length
            ? scale.indexToX(bar.index + 1)
            : bar.index > 0 ? scale.indexToX(bar.index - 1) : x + scale.barWidth * 1.8
          const spacing = Math.max(scale.barWidth, Math.abs(neighbor - x))
          const room = Math.max(8, spacing - scale.barWidth - gap)
          const sideSize = Math.max(6, Math.min(11, room / 1.55, Math.max(8, scale.barWidth * 1.15)))
          const triangleSize = Math.max(8, Math.min(11, scale.barWidth * 1.15))
          if (x < rect.x - triangleSize || x > rect.x + rect.width + triangleSize) continue
          const high = Number.isFinite(bar.high) ? bar.high : mark.price
          const low = Number.isFinite(bar.low) ? bar.low : mark.price
          const highY = scale.priceToY(high)
          const lowY = scale.priceToY(low)
          const priceY = scale.priceToY(mark.price)
          const color = mark.color ?? (mark.side === 'buy' ? BUY : SELL)
          if (priceY >= rect.y - sideSize && priceY <= rect.y + rect.height + sideSize) {
            const arrow = placeFillSideArrow(x, scale.barWidth, priceY, sideSize, gap, left, right)
            hits.push(fillSideHit(arrow, mark.price, mark.side, color))
            paintSideArrow(ctx, arrow, color)
          }
          const tipY = placeFillArrow(mark.side, highY, lowY, triangleSize, triangleGap, top, bottom)
          paintTriangle(ctx, x, tipY, triangleSize, mark.side, color)
          if (mark.label) {
            const labelY = mark.side === 'buy' ? tipY + triangleSize + 11 : tipY - triangleSize - 11
            paintLabel(ctx, mark.label, x, labelY, color, left, right)
          }
        }
        ctx.restore()
      }
    }
  }
  const axis: ChartPlugin = {
    kind: 'overlay',
    plugin: {
      descriptor: { id: STUDY_FILL_AXIS_ID, name: '回测成交价', layer: 'ui' },
      render(ctx, frame) {
        const snap = host.snap
        if (!snap) return
        const scale = overlayScale(frame)
        const rect = frame.viewport.chartRect
        const y = scale.priceToY(snap.price)
        if (y < rect.y || y > rect.y + rect.height) return
        const axisWidth = frame.viewport.priceAxisWidth ?? 70
        const left = rect.x + rect.width + 1
        const height = 20
        const font = frame.theme.font
        ctx.save()
        ctx.fillStyle = snap.color
        ctx.fillRect(left, y - height / 2, Math.max(8, axisWidth - 2), height)
        ctx.fillStyle = '#fff'
        ctx.font = `600 ${font.sizeSmall}px ${font.family}`
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(snap.label, left + 7, y)
        ctx.restore()
      }
    }
  }
  const host = Object.assign(plugin, { marks: snapshot, hits, axis }) as FillMarkerPlugin
  return host
}

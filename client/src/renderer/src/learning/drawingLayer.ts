import { overlayScale, type ChartPlugin, type FrameScale } from '@tradecanvas/chart'
import { measurement, measurementLabelX, type Anchor, type Drawing, type Point } from './drawings'

type Segment = [Point, Point]
type Box = Point & { width: number; height: number }
type Target = { id: string; handles: Point[]; lines: Segment[]; label?: Box }
export type Scene = {
  items: Drawing[]; selected?: string; draft?: Drawing; cursor?: Anchor
  reference?: Drawing[]; frozen?: boolean
}

export function contains(box: Box, p: Point) {
  return p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height
}

function near([a, b]: Segment, p: Point) {
  const dx = b.x - a.x, dy = b.y - a.y
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) <= 6
}

function linesFor(kind: Drawing['kind'], [a, b, c]: Point[], box: Box): Segment[] {
  const left = box.x, right = left + box.width
  if (kind === 'horizontal') return [[{ x: left, y: a.y }, { x: right, y: a.y }]]
  if (!b) return []
  const dx = b.x - a.x, dy = b.y - a.y
  if (kind === 'rectangle') {
    const u = { x: a.x, y: b.y }, v = { x: b.x, y: a.y }
    return [[a, u], [u, b], [b, v], [v, a]]
  }
  if (kind === 'arrow') {
    const angle = Math.atan2(dy, dx)
    const wing = (theta: number) => ({ x: b.x - 12 * Math.cos(theta), y: b.y - 12 * Math.sin(theta) })
    return [[a, b], [b, wing(angle - 0.45)], [b, wing(angle + 0.45)]]
  }
  if (kind === 'ray' && dx) {
    const x = dx > 0 ? Math.max(right, b.x) : Math.min(left, b.x)
    return [[a, { x, y: a.y + dy * (x - a.x) / dx }]]
  }
  if (kind === 'channel' && c && dx) {
    const through = (p: Point, x: number) => ({ x, y: p.y + dy * (x - p.x) / dx })
    return [a, c].map(p => [through(p, left), through(p, right)])
  }
  return [[a, b]]
}

// Render and hit-test the same CSS-pixel geometry. Only personal objects are
// targets. TradeCanvas owns the viewport, axes, OHLC and author markers.
export function drawingLayer(index: Map<number, number>, scene: () => Scene) {
  let frame: { scale: FrameScale; box: Box } | undefined
  let targets: Target[] = []
  const plugin: ChartPlugin = { kind: 'overlay', plugin: {
    descriptor: { id: 'lesson-notes', name: '我的标注', layer: 'overlay' },
    render(ctx, context) {
      const scale = overlayScale(context), box = context.viewport.chartRect
      frame = { scale, box }
      const { items, selected, draft, cursor, reference, frozen } = scene()
      targets = []
      if (!items.length && !draft && !cursor && !reference?.length) return
      const pixel = (p: Anchor) => ({ x: scale.indexToX(index.get(p.time)!), y: scale.priceToY(p.price) })
      ctx.save()
      ctx.beginPath()
      ctx.rect(box.x, box.y, box.width, box.height)
      ctx.clip()
      ctx.font = '13px sans-serif'
      ctx.textBaseline = 'middle'
      ctx.lineWidth = 2
      function dot(p: Point, color: string) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, 4.5, 0, 2 * Math.PI)
        ctx.fillStyle = '#101b2c'
        ctx.fill()
        ctx.strokeStyle = color
        ctx.stroke()
      }
      const captions: { x: number; y: number; width: number }[] = []
      function draw(item: Drawing, pending = false, answer = false) {
        const handles = item.points.map(pixel)
        const lines = linesFor(item.kind, handles, box)
        const target: Target = { id: item.id, handles, lines }
        const active = !answer && (item.id === selected || pending)
        const color = answer ? '#ffad48' : active ? '#80d9ff' : '#489cff'
        ctx.strokeStyle = color
        ctx.setLineDash(answer ? [8, 6] : pending ? [5, 4] : [])
        ctx.beginPath()
        for (const [a, b] of lines) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y) }
        ctx.stroke()
        ctx.setLineDash([])
        const label = item.kind === 'measure' && handles.length === 2 ? measurement(item.points, index) : item.text
        const anchor = handles[handles.length - 1]
        if (label && contains(box, anchor)) {
          const width = Math.min(box.width, ctx.measureText(label).width + 12)
          const x = item.kind === 'measure'
            ? measurementLabelX(box.x, box.x + box.width, anchor.x, width)
            : Math.max(box.x, Math.min(anchor.x + 5, box.x + box.width - width))
          const top = Math.max(box.y, Math.min(anchor.y - 26, box.y + box.height - 22))
          let y = top
          const occupied = (row: number) => captions.some(c =>
            Math.abs(c.y - row) < 24 && c.x < x + width && x < c.x + c.width)
          if (occupied(y)) {
            // Measurements on one candle can end only a pixel apart.
            for (let gap = 24; gap < box.height; gap += 24) {
              const row = [top - gap, top + gap].find(v => v >= box.y && v + 22 <= box.y + box.height && !occupied(v))
              if (row !== undefined) { y = row; break }
            }
          }
          captions.push({ x, y, width })
          target.label = { x, y, width, height: 22 }
          ctx.fillStyle = answer ? '#81461b' : '#173b60'
          ctx.fillRect(x, y, width, 22)
          ctx.fillStyle = '#fff'
          ctx.fillText(label, x + 6, y + 11, Math.max(1, width - 12))
        }
        if (active) for (const p of handles) dot(p, color)
        if (!pending && !answer && !frozen) targets.push(target)
      }
      for (const item of items) draw(item)
      for (const item of reference ?? []) draw(item, false, true)
      if (draft) draw(draft, true)
      if (cursor) dot(pixel(cursor), '#ffd076')
      ctx.restore()
    }
  } }
  return {
    plugin,
    get frame() { return frame },
    hit(p: Point, selected?: string) {
      const current = targets.find(t => t.id === selected)
      const handle = current?.handles.findIndex(q => Math.hypot(p.x - q.x, p.y - q.y) <= 8) ?? -1
      if (current && handle >= 0) return { id: current.id, handle }
      for (let i = targets.length - 1; i >= 0; i--) {
        const t = targets[i]
        if ((t.label && contains(t.label, p)) || t.lines.some(line => near(line, p)) ||
            t.handles.some(q => Math.hypot(p.x - q.x, p.y - q.y) <= 6)) return { id: t.id, handle: -1 }
      }
      return undefined
    }
  }
}

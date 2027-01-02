import { overlayScale, pluginKey, type Chart, type ChartPlugin } from '@tradecanvas/chart'
import type { Output } from '../../../shared/application/contract'
import { normalizeBarTime } from '../python/seriesCache'

// Separate from native drawings, layout persistence and the user's undo stack.
export function mountTaskLayer(chart: Chart, drawings: Output<'drawing_apply'>['drawings'],
  onFirstFrame?: (painted: boolean) => void) {
  const layer: ChartPlugin = { kind: 'overlay', plugin: {
    descriptor: { id: 'task-notes-' + crypto.randomUUID(), name: '任务标注', layer: 'overlay' },
    render(ctx, frame) {
      const scale = overlayScale(frame)
      const box = frame.viewport.chartRect
      const index = new Map(frame.data.map((bar, i) => [normalizeBarTime(bar.time), i]))
      ctx.save()
      ctx.beginPath()
      ctx.rect(box.x, box.y, box.width, box.height)
      ctx.clip()
      ctx.lineWidth = 2
      for (const { kind, anchors } of drawings) {
        const [a, b] = anchors
        const i = index.get(a.timeMs), j = index.get(b.timeMs)
        if (i === undefined || j === undefined) continue
        const x = scale.indexToX(i), y = scale.priceToY(a.price)
        const u = scale.indexToX(j), v = scale.priceToY(b.price)
        if (kind === 'line') {
          ctx.strokeStyle = '#f4af41'
          ctx.beginPath()
          ctx.moveTo(x, y)
          ctx.lineTo(u, v)
          ctx.stroke()
        } else {
          ctx.strokeStyle = '#419bff'
          ctx.fillStyle = 'rgba(65,155,255,0.15)'
          ctx.fillRect(x, y, u-x, v-y)
          ctx.strokeRect(x, y, u-x, v-y)
        }
      }
      ctx.restore()
      onFirstFrame?.(true)
      onFirstFrame = undefined
    }
  } }
  chart.plugins.register(layer)
  if (!chart.plugins.list().includes(layer)) throw Error('任务图层未挂载')
  chart.requestRender()
  return () => {
    onFirstFrame?.(false)
    onFirstFrame = undefined
    if (!chart.plugins.list().includes(layer)) return false
    chart.plugins.unregister(pluginKey(layer))
    chart.requestRender()
    return true
  }
}

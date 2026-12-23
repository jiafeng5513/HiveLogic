import { overlayScale, type ChartPlugin } from '@tradecanvas/chart'
import { normalizeBarTime } from '../python/seriesCache'

export function studyLocation(time: number, label: string): ChartPlugin {
  return {
    kind: 'overlay',
    plugin: {
      descriptor: { id: 'study-location', name: '回测定位' },
      render(ctx, frame) {
        const scale = overlayScale(frame)
        const rect = frame.viewport.chartRect
        for (let i = scale.visible.from; i <= scale.visible.to; i++) {
          const bar = frame.data[i]
          if (normalizeBarTime(bar.time) !== time) continue
          const x = scale.indexToX(i)
          const y = scale.priceToY(bar.close)
          const bottom = rect.y + rect.height
          ctx.save()
          ctx.beginPath()
          ctx.rect(rect.x, rect.y, rect.width, rect.height)
          ctx.clip()
          ctx.fillStyle = 'rgba(69,154,255,0.22)'
          const width = Math.max(10, scale.barWidth)
          ctx.fillRect(x - width / 2, rect.y, width, rect.height)
          ctx.strokeStyle = '#83caff'
          ctx.lineWidth = 2
          ctx.setLineDash([6, 4])
          ctx.beginPath()
          ctx.moveTo(x, rect.y)
          ctx.lineTo(x, bottom)
          ctx.stroke()
          ctx.setLineDash([])
          ctx.fillStyle = '#1267ba'
          ctx.font = 'bold 12px sans-serif'
          ctx.textBaseline = 'middle'
          ctx.textAlign = 'center'
          const w = ctx.measureText(label).width + 16
          const left = Math.max(rect.x, Math.min(x - w / 2, rect.x + rect.width - w))
          const top = y < rect.y + 40 ? bottom - 30 : rect.y + 8
          ctx.fillRect(left, top, w, 22)
          ctx.fillStyle = '#fff'
          ctx.fillText(label, left + w / 2, top + 11)
          ctx.beginPath()
          ctx.arc(x, y, 5, 0, Math.PI * 2)
          ctx.fillStyle = '#168aff'
          ctx.fill()
          ctx.strokeStyle = '#fff'
          ctx.stroke()
          ctx.restore()
          break
        }
      }
    }
  }
}

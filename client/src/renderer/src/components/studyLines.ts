import { overlayScale, type ChartPlugin } from '@tradecanvas/chart'
import type { StudyReport } from '@shared/ipc'
import { normalizeBarTime } from '../python/seriesCache'

// A transient overlay belongs to one report, never to the indicator registry or layout.
export function studyLines(report: StudyReport, runId: string, focus?: number): ChartPlugin {
  const index = new Map(report.decisionIndex.map(({ time }, i) => [time, i]))
  return {
    kind: 'overlay',
    plugin: {
      descriptor: { id: 'study-lines-' + runId, name: '策略图层' },
      render(ctx, frame) {
        const scale = overlayScale(frame)
        const rect = frame.viewport.chartRect
        ctx.save()
        ctx.beginPath()
        ctx.rect(rect.x, rect.y, rect.width, rect.height)
        ctx.clip()
        ctx.lineWidth = 1.5
        for (const line of report.lines ?? []) {
          let prev: { i: number; x: number; y: number } | undefined
          for (let j = Math.max(0, scale.visible.from - 1);
               j <= Math.min(frame.data.length - 1, scale.visible.to + 1); j++) {
            const time = normalizeBarTime(frame.data[j].time)
            const i = index.get(time)
            const value = i === undefined ? null : line.values[i]
            if (i === undefined || value == null || !Number.isFinite(value)) {
              prev = undefined
              continue
            }
            const x = scale.indexToX(j)
            const y = scale.priceToY(value)
            ctx.fillStyle = ctx.strokeStyle = line.colors[i] ?? '#e5ac43'
            if (prev && prev.i + 1 === i) {
              ctx.beginPath()
              ctx.moveTo(prev.x, prev.y)
              ctx.lineTo(x, y)
              ctx.stroke()
            } else ctx.fillRect(x - 1, y - 1, 2, 2)
            if (focus === time) {
              ctx.beginPath()
              ctx.arc(x, y, 4, 0, Math.PI * 2)
              ctx.fill()
            }
            prev = { i, x, y }
          }
        }
        ctx.restore()
      }
    }
  }
}

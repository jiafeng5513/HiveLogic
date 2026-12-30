import type { LessonChart, Reference } from '../shared/courses'
import { safeText, validShape, type Drawing } from '../shared/lessonDrawings'

export function checkedDrawings(items: Drawing[], chart: LessonChart, reference = false): Drawing[] {
  if (!Array.isArray(items) || items.length > 100) throw new Error('每图最多 100 个个人标注')
  const bars = new Map(chart.bars.map(b => [b.time, b]))
  const ids = new Set<string>()
  return items.map((d, i) => {
    const pattern = reference ? /^ref-[a-z0-9_-]{1,64}$/ : /^d[1-9]\d{0,12}$/
    if (!d || typeof d.id !== 'string' || !pattern.test(d.id) || ids.has(d.id) ||
        !chart.exercise?.tools.includes(d.kind) || !Array.isArray(d.points) || !validShape(d.kind, d.points) ||
        Object.keys(d).some(k => !['id', 'kind', 'points', 'text'].includes(k))) throw new Error(`drawings[${i}] 标注编号、工具或形状无效 (id/kind/points)`)
    ids.add(d.id)
    if (d.kind === 'text' ? !safeText(d.text ?? '') : d.text !== undefined) throw new Error('标注文字无效')
    const points = d.points.map(({ time, price, snap }) => {
      const bar = bars.get(time)
      if (!bar || (snap !== undefined && (!['open','high','low','close'].includes(snap) || bar[snap] !== price))) {
        throw new Error(`drawings[${i}].points 锚点时间或四价不属于本阶段行情 (time/price/snap)`)
      }
      return { time, price, snap }
    })
    return { id: d.id, kind: d.kind, points, text: d.text }
  })
}

export function checkedReference(chart: LessonChart, raw: ReturnType<typeof JSON.parse>): Reference {
  if (raw?.schema !== 1 || raw.exercise !== chart.exercise?.id || raw.stage !== chart.exercise?.stage ||
      !Array.isArray(raw.drawings) || !raw.drawings.length || (raw.targetTime !== undefined &&
        (!Number.isSafeInteger(raw.targetTime) || Math.abs(raw.targetTime) > 8640000000000000))) throw Error('参考文件与题目不匹配 (schema/exercise/stage/drawings/targetTime)')
  const drawings = raw.drawings.map((d: Drawing & { style?: { color: string; line: string; width: number } }) => {
    const { style, ...shape } = d
    if (style && (style.color !== 'orange' || style.line !== 'dashed' || style.width !== 2)) throw Error('参考线样式无效')
    return shape
  })
  return { drawings: checkedDrawings(drawings, chart, true), targetTime: raw.targetTime }
}

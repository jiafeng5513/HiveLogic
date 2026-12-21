/**
 * Map Python envelope drawings (time + value) onto TradeCanvas IndicatorDrawing
 * points (bar index + value). Unmatched times are dropped — never snap to nearest.
 */
import type { DataSeries, IndicatorDrawing, IndicatorPoint, IndicatorTableCell } from '@tradecanvas/chart'
import { normalizeBarTime } from './seriesCache'

type TimePoint = { time: number; value: number }

const EXTENDS = new Set(['none', 'left', 'right', 'both'])
const LABEL_POSITIONS = new Set(['above', 'below', 'left', 'right', 'center'])
const LABEL_STYLES = new Set(['bubble', 'text'])
const LINE_STYLES = new Set(['solid', 'dashed', 'dotted'])
const TABLE_POSITIONS = new Set([
  'top-left',
  'top-center',
  'top-right',
  'middle-left',
  'middle-center',
  'middle-right',
  'bottom-left',
  'bottom-center',
  'bottom-right'
])

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function buildBarIndex(data: DataSeries): Map<number, number> {
  const map = new Map<number, number>()
  for (let i = 0; i < data.length; i++) {
    map.set(normalizeBarTime(data[i].time), i)
  }
  return map
}

function mapPoint(
  raw: unknown,
  byTime: Map<number, number>
): IndicatorPoint | null {
  const row = asRecord(raw)
  if (!row) return null
  const time = typeof row.time === 'number' && Number.isFinite(row.time) ? row.time : null
  const value = typeof row.value === 'number' && Number.isFinite(row.value) ? row.value : null
  if (time == null || value == null) return null
  const bar = byTime.get(normalizeBarTime(time))
  if (bar == null) return null
  return { bar, value }
}

function optionalString(row: Record<string, unknown>, key: string): string | undefined {
  return typeof row[key] === 'string' ? (row[key] as string) : undefined
}

function optionalNumber(row: Record<string, unknown>, key: string): number | undefined {
  const v = row[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

export type MapDrawingsResult = {
  drawings: IndicatorDrawing[]
  dropped: number
}

/** Convert raw Python drawings; count dropped shapes (bad shape or unknown time). */
export function mapDrawingsToBars(
  raw: unknown[] | undefined,
  data: DataSeries
): MapDrawingsResult {
  if (!raw?.length || data.length === 0) {
    return { drawings: [], dropped: raw?.length ? raw.length : 0 }
  }
  const byTime = buildBarIndex(data)
  const drawings: IndicatorDrawing[] = []
  let dropped = 0

  for (const item of raw) {
    const row = asRecord(item)
    if (!row || typeof row.kind !== 'string') {
      dropped += 1
      continue
    }

    if (row.kind === 'line' || row.kind === 'box') {
      const from = mapPoint(row.from, byTime)
      const to = mapPoint(row.to, byTime)
      if (!from || !to) {
        dropped += 1
        continue
      }
      const extend =
        typeof row.extend === 'string' && EXTENDS.has(row.extend)
          ? (row.extend as 'none' | 'left' | 'right' | 'both')
          : undefined
      const lineStyle =
        typeof row.lineStyle === 'string' && LINE_STYLES.has(row.lineStyle)
          ? (row.lineStyle as 'solid' | 'dashed' | 'dotted')
          : undefined

      if (row.kind === 'line') {
        drawings.push({
          kind: 'line',
          from,
          to,
          color: optionalString(row, 'color'),
          width: optionalNumber(row, 'width'),
          lineStyle,
          extend
        })
      } else {
        drawings.push({
          kind: 'box',
          from,
          to,
          color: optionalString(row, 'color'),
          fill: optionalString(row, 'fill'),
          width: optionalNumber(row, 'width'),
          lineStyle,
          extend,
          text: optionalString(row, 'text'),
          textColor: optionalString(row, 'textColor'),
          textSize: optionalNumber(row, 'textSize')
        })
      }
      continue
    }

    if (row.kind === 'label') {
      const at = mapPoint(row.at, byTime)
      if (!at || typeof row.text !== 'string') {
        dropped += 1
        continue
      }
      const position =
        typeof row.position === 'string' && LABEL_POSITIONS.has(row.position)
          ? (row.position as 'above' | 'below' | 'left' | 'right' | 'center')
          : undefined
      const style =
        typeof row.style === 'string' && LABEL_STYLES.has(row.style)
          ? (row.style as 'bubble' | 'text')
          : undefined
      drawings.push({
        kind: 'label',
        at,
        text: row.text,
        position,
        style,
        color: optionalString(row, 'color'),
        textColor: optionalString(row, 'textColor'),
        size: optionalNumber(row, 'size')
      })
      continue
    }

    if (row.kind === 'table') {
      const position =
        typeof row.position === 'string' && TABLE_POSITIONS.has(row.position)
          ? (row.position as
              | 'top-left'
              | 'top-center'
              | 'top-right'
              | 'middle-left'
              | 'middle-center'
              | 'middle-right'
              | 'bottom-left'
              | 'bottom-center'
              | 'bottom-right')
          : null
      const columns = optionalNumber(row, 'columns')
      const rows = optionalNumber(row, 'rows')
      const cellsRaw = row.cells
      if (!position || columns == null || rows == null || !Array.isArray(cellsRaw)) {
        dropped += 1
        continue
      }
      const cells: IndicatorTableCell[] = []
      for (const cell of cellsRaw) {
        const c = asRecord(cell)
        if (!c) continue
        const column = optionalNumber(c, 'column')
        const crow = optionalNumber(c, 'row')
        if (column == null || crow == null) continue
        cells.push({
          column,
          row: crow,
          text: optionalString(c, 'text'),
          color: optionalString(c, 'color'),
          textColor: optionalString(c, 'textColor'),
          size: optionalNumber(c, 'size'),
          align: optionalString(c, 'align') as 'left' | 'center' | 'right' | undefined,
          verticalAlign: optionalString(c, 'verticalAlign') as
            | 'top'
            | 'middle'
            | 'bottom'
            | undefined
        })
      }
      drawings.push({
        kind: 'table',
        position,
        columns,
        rows,
        cells,
        background: optionalString(row, 'background'),
        frameColor: optionalString(row, 'frameColor'),
        frameWidth: optionalNumber(row, 'frameWidth'),
        borderColor: optionalString(row, 'borderColor'),
        borderWidth: optionalNumber(row, 'borderWidth')
      })
      continue
    }

    dropped += 1
  }

  return { drawings, dropped }
}

/** Exported for tests / diagnostics helpers. */
export type { TimePoint }

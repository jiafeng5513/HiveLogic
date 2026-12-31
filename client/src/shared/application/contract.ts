import { z } from 'zod'

export const version = '0.1' as const
export const pageSize = 300
const ref = z.string().min(1).max(128)
const ms = z.int().nonnegative()
const revision = z.int().positive()
const range = z.strictObject({ from: ms, to: ms })
const market = z.strictObject({
  symbol: ref, timeframe: ref, exchange: z.enum(['binance', 'okx']), product: z.enum(['spot', 'usdm', 'coinm'])
})
const chart = z.strictObject({
  chartRef: ref, tabRef: ref, cell: z.int().nonnegative(), market,
  feed: z.enum(['loading','ready','error','empty']),
  active: z.boolean(), ready: z.boolean(), revision, visible: range.nullable()
})
const bar = z.strictObject({
  time: ms, open: z.number(), high: z.number(), low: z.number(), close: z.number(),
  volume: z.number().nonnegative(), closed: z.boolean()
})
const permission = z.enum(['read','locate','open','annotate','indicators'])
const anchor = z.strictObject({ timeMs: ms, price: z.number().positive() })
const drawing = z.strictObject({ kind: z.enum(['line','rectangle']), anchors: z.array(anchor).length(2) })
const write = { chartRef: ref, expectedRevision: revision, taskId: ref, requestId: ref }
const indicator = z.strictObject({
  instanceId: ref, id: ref, name: ref, shown: z.boolean(), origin: z.enum(['native','python']),
  params: z.record(ref, z.union([z.number(), z.string().max(256), z.boolean()])),
  sourceVersion: ref.nullable(), computedAtMs: ms.nullable(),
  status: z.enum(['ready','pending','stale','failed']), retained: z.boolean()
})
export type Indicator = z.infer<typeof indicator>
const source = { chartRef: ref, snapshotRef: ref, revision, market }
const page = z.strictObject({
  ...source, asOfMs: ms, intervalMs: ms, closedOnly: z.boolean(),
  fromMs: ms.nullable(), toMs: ms.nullable(),
  source: z.literal('loaded'), timeUnit: z.literal('ms'), total: z.int().nonnegative(),
  coverage: z.strictObject({ fromMs: ms, toMs: ms }).nullable(),
  bars: z.array(bar).max(pageSize), gapsBeforeMs: z.array(ms), nextCursor: ms.nullable()
})
export const tools = {
  app_context: {
    permission: 'read', input: z.strictObject({}),
    output: z.strictObject({ version: z.literal(version), instanceId: ref, workspaceEpoch: revision, activeChartRef: ref.nullable(),
      permissions: z.array(permission) })
  },
  chart_list: {
    permission: 'read', input: z.strictObject({}),
    output: z.strictObject({ charts: z.array(chart), unmounted: z.int().nonnegative() })
  },
  market_bars: {
    permission: 'read',
    input: z.union([
      z.strictObject({ chartRef: ref, fromMs: ms.optional(), toMs: ms.optional(), closedOnly: z.boolean().optional() }),
      z.strictObject({ snapshotRef: ref, cursor: ms.optional() })
    ]),
    output: page
  },
  chart_open: {
    permission: 'open',
    input: z.strictObject({ market: market.extend({
      symbol: z.string().regex(/^[A-Z0-9][A-Z0-9_-]{1,47}$/), timeframe: z.enum(['15m','1h'])
    }), requestId: ref }),
    output: z.strictObject({ tabRef: ref, market, state: z.literal('created') })
  },
  drawing_apply: {
    permission: 'annotate',
    input: z.strictObject({ ...write, drawings: z.array(drawing).min(1).max(12) }),
    output: z.strictObject({ chartRef: ref, taskId: ref, drawings: z.array(drawing.extend({ id: ref })) })
  },
  drawing_clear: {
    permission: 'annotate', input: z.strictObject(write),
    output: z.strictObject({ chartRef: ref, taskId: ref, removed: z.int().nonnegative() })
  },
  indicator_list: {
    permission: 'indicators', input: z.strictObject({ chartRef: ref }),
    output: z.strictObject({ chartRef: ref, revision, indicators: z.array(indicator),
      calculation: z.enum(['idle','pending','ready','failed','stale']) })
  },
  indicator_values: {
    permission: 'indicators',
    input: z.strictObject({ chartRef: ref, instanceId: ref, expectedRevision: revision, fromMs: ms, toMs: ms }),
    output: z.strictObject({ chartRef: ref, revision, indicator, asOfMs: ms, rows: z.array(z.strictObject({
      timeMs: ms, closed: z.boolean(), state: z.enum(['value','warmup','missing']),
      values: z.record(ref, z.number().nullable())
    })).max(pageSize) })
  },
  chart_locate: {
    permission: 'locate',
    input: z.strictObject({ chartRef: ref, snapshotRef: ref, expectedRevision: revision, timeMs: ms, requestId: ref }),
    output: z.strictObject({ chartRef: ref, matchedTimeMs: ms, close: z.number(), visible: z.literal(true),
      fixed: z.literal(true), range, previousRange: range.nullable() })
  }
} as const

export type Tool = keyof typeof tools
export type Permission = z.infer<typeof permission>
export type Input<T extends Tool> = z.infer<typeof tools[T]['input']>
export type Output<T extends Tool> = z.infer<typeof tools[T]['output']>
export type ChartInfo = z.infer<typeof chart>
export type Market = z.infer<typeof market>
export type SnapshotBar = z.infer<typeof bar>
export type ErrorCode = 'INVALID_ARGUMENT' | 'NOT_READY' | 'STALE_REF' | 'VERSION_CONFLICT' |
  'SNAPSHOT_EXPIRED' | 'PERMISSION_DENIED' | 'LIMIT_EXCEEDED' | 'BAR_NOT_LOADED' |
  'DATA_CHANGED' | 'REQUEST_CONFLICT' | 'UNSUPPORTED_TIMEFRAME' | 'TIMEOUT' | 'INVALID_DATA'
export type Result<T extends Tool> = { ok: true; data: Output<T>; requestId?: string } |
  { ok: false; error: { code: ErrorCode; message: string; retryable: boolean }; requestId?: string }

export class ApplicationError extends Error {
  constructor(readonly code: ErrorCode, message: string) { super(message) }
}

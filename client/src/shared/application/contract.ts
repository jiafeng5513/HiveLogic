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
const permission = z.enum(['read','locate','open','annotate','indicators','reports','disk','draft','diagnostics','write','execute'])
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
  source: z.enum(['loaded','report']), timeUnit: z.literal('ms'), total: z.int().nonnegative(),
  coverage: z.strictObject({ fromMs: ms, toMs: ms }).nullable(),
  bars: z.array(bar).max(pageSize), gapsBeforeMs: z.array(ms), nextCursor: ms.nullable()
})
const reportKey = { reportRef: ref, version: ref }
const reportSource = {
  ...reportKey, market, chartRef: ref.nullable(), chartRevision: revision.nullable(),
  snapshotRef: ref.nullable(), historyId: ref.nullable(), snapshotKind: z.enum(['chart','history','unavailable'])
}
const table = z.enum(['decisions','fills','trades'])
const outcome = z.enum(['up','flat','down','incomplete'])
const textSource = {
  path: z.string().max(512), contextRef: ref, diskVersion: ref, diskChanged: z.boolean(),
  text: z.string().max(16384), truncated: z.boolean(), redacted: z.boolean()
}
const selectedPath = z.strictObject({ path: z.string().min(1).max(512).optional() })
const mutation = { requestId: ref }
const target = { chartRef: ref, expectedRevision: revision, snapshotRef: ref }
const change = z.strictObject({
  changeId: ref, version: ref, path: z.string().max(512), scope: z.literal('isolated-copy'),
  phase: z.enum(['preview','applied','reverted']), diff: z.string().optional(),
  proposedVersion: ref.optional(), restoreVersion: ref.optional()
})
const run = z.strictObject({
  runId: ref, requestId: ref, kind: z.enum(['indicator','study']),
  status: z.enum(['queued','running','cancelling','cancelled','timed_out','failed','succeeded']),
  ...target, started: ms, ended: ms.optional(), progress: ms, total: ms,
  scriptVersion: ref, dataVersion: ref, python: ref.optional(), sdk: ref.optional(),
  parameter: z.int(), logs: z.array(z.string().max(200)).max(12),
  changeId: ref.optional(), last: z.number().optional(), timeMs: ms.optional(),
  rendered: z.boolean().optional(), report: z.strictObject({
    decisions: ms, fills: ms, equity: ref, firstSignalMs: ms.nullable(), firstFillMs: ms.nullable()
  }).optional()
})
export const tools = {
  workspace_patch: {
    permission: 'disk',
    input: z.union([
      z.strictObject({ ...mutation, action: z.literal('preview'), version: ref,
        find: z.string().min(1).max(2048), replace: z.string().max(2048) }),
      z.strictObject({ ...mutation, action: z.literal('apply'), version: ref, changeId: ref })
    ]), output: change
  },
  change_revert: {
    permission: 'write', input: z.strictObject({ ...mutation, changeId: ref, version: ref }), output: change
  },
  indicator_run: {
    permission: 'execute', input: z.strictObject({ ...mutation, ...target, changeId: ref,
      length: z.int().min(1).max(100).default(20) }), output: run
  },
  study_run: {
    permission: 'execute', input: z.strictObject({ ...mutation, ...target, period: z.int().min(1).max(50).default(3) }), output: run
  },
  run_get: { permission: 'execute', input: z.strictObject({ runId: ref }), output: run },
  run_cancel: { permission: 'execute', input: z.strictObject({ ...mutation, runId: ref }), output: run },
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
  study_list: {
    permission: 'reports', input: z.strictObject({}),
    output: z.strictObject({ researchAvailable: z.literal(false), reports: z.array(z.strictObject({
      ...reportSource, strategy: z.string(), pinned: z.boolean(), stale: z.boolean(), checks: z.array(z.string()),
      decisionCount: ms, fillCount: ms, tradeCount: ms, warmup: ms
    })) })
  },
  study_query: {
    permission: 'reports',
    input: z.strictObject({ ...reportKey, table, cursor: ms.optional(), limit: z.int().min(1).max(50).optional(),
      checks: z.record(ref, z.boolean().nullable()).optional(), outcome: outcome.optional() }),
    output: z.strictObject({ ...reportSource, table, total: ms, nextCursor: ms.nullable(),
      rows: z.array(z.strictObject({ index: ms, barNumber: revision.optional(), timeMs: ms.optional(),
        close: z.number().nullable().optional(), laterClose: z.number().nullable().optional(), outcome: outcome.nullable().optional(),
        record: z.record(z.string(), z.json()) })).max(50) })
  },
  study_locate: {
    permission: 'locate',
    input: z.strictObject({ ...reportKey, chartRef: ref, expectedRevision: revision, requestId: ref,
      signalTimeMs: ms, target: z.enum(['signal','fill']) }),
    output: z.strictObject({ ...reportSource, target: z.enum(['signal','fill']), signalTimeMs: ms,
      matchedTimeMs: ms, close: z.number(), visible: z.literal(true), fixed: z.literal(true),
      range, previousRange: range.nullable() })
  },
  workspace_read: {
    permission: 'disk', input: selectedPath, output: z.strictObject(textSource)
  },
  editor_context: {
    permission: 'draft', input: selectedPath, output: z.strictObject({ ...textSource,
      modelVersion: revision, modified: z.boolean(), differsFromDisk: z.boolean(),
      selection: z.strictObject({ startLine: revision, startColumn: revision, endLine: revision, endColumn: revision }).nullable() })
  },
  diagnostics_list: {
    permission: 'diagnostics', input: z.strictObject({ contextRef: ref.optional() }),
    output: z.strictObject({ path: z.string(), contextRef: ref, modelVersion: revision,
      truncated: z.boolean(), stale: z.boolean(), entries: z.array(z.strictObject({
        source: z.enum(['editor','log']), line: ms.nullable(), column: ms.nullable(), severity: ref, message: z.string().max(512)
      })).max(40) })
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
  'DATA_CHANGED' | 'REQUEST_CONFLICT' | 'UNSUPPORTED_TIMEFRAME' | 'TIMEOUT' | 'INVALID_DATA' | 'NO_FILL' | 'REPORT_RELEASED'
export type Result<T extends Tool> = { ok: true; data: Output<T>; requestId?: string } |
  { ok: false; error: { code: ErrorCode; message: string; retryable: boolean }; requestId?: string }

export class ApplicationError extends Error {
  constructor(readonly code: ErrorCode, message: string) { super(message) }
}

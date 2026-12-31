import type { Chart } from '@tradecanvas/chart'
import { ApplicationError, pageSize, type Indicator, type ChartInfo, type Output, type Input } from '../../../shared/application/contract'
import { normalizeBarTime, type CachedSeries } from '../python/seriesCache'

export type Calculation = {
  cached: CachedSeries
  exchange: string
  product: string
  inputs: Record<string, unknown>
  revision?: string
  lookback: number
  epoch: number
}
export type IndicatorEvidence = {
  results: Map<string, Calculation>
  failures: Set<string>
  enabled: Set<string>
  epoch: number
}

function parameters(params: Record<string, unknown>) {
  const result: Indicator['params'] = {}
  for (const [key, value] of Object.entries(params)) {
    if (key.startsWith('_') || /password|secret|token|api.?key|path/i.test(key)) continue
    if (typeof value === 'string' && (value.includes('/') || value.includes('\\') || value.length > 256)) continue
    if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') result[key] = value
  }
  return result
}

function sameMarket(result: Calculation, { market }: ChartInfo) {
  return result.exchange === market.exchange && result.product === market.product &&
    result.cached.symbol === market.symbol && result.cached.timeframe === market.timeframe
}

export function readIndicators(chart: Chart, info: ChartInfo, evidence?: IndicatorEvidence): Output<'indicator_list'> {
  const bars = chart.getData()
  const indicators = chart.getActiveIndicators().map((item): Indicator => {
    const result = evidence?.results.get(item.id)
    const failed = evidence?.failures.has(item.id)
    const params = parameters(item.params)
    let status: Indicator['status'] = 'ready'
    if (failed) status = 'failed'
    else if (result) {
      const previous = result.cached.bars
      if (!sameMarket(result, info) || result.epoch !== evidence?.epoch || !evidence.enabled.has(item.id) ||
          Object.entries(parameters(result.inputs)).some(([key, value]) => params[key] !== value) ||
          previous?.length !== bars.length || previous.some((old, i) => {
            const b = bars[i]
            return old.time !== b.time || old.close !== b.close || old.open !== b.open ||
              old.low !== b.low || old.high !== b.high || old.volume !== b.volume
          })) status = 'stale'
    } else if (evidence?.enabled.has(item.id) || !chart.getIndicatorOutput(item.instanceId, { drawn: true })?.series)
      status = 'pending'
    return {
      id: item.id, instanceId: item.instanceId, name: item.descriptor.name, shown: item.shown,
      origin: result || failed || evidence?.enabled.has(item.id) ? 'python' : 'native',
      params, status, retained: !!result && sameMarket(result, info) && (status === 'failed' || status === 'stale'),
      computedAtMs: result?.cached.updatedAt ?? null, sourceVersion: result?.revision ?? null
    }
  })
  const missing = evidence && [...evidence.enabled].some(id => !indicators.some(item => item.id === id))
  const calculation = evidence?.failures.size ? 'failed' : missing || indicators.some(i => i.status === 'pending')
    ? 'pending' : indicators.some(i => i.status === 'stale') ? 'stale' : indicators.length ? 'ready' : 'idle'
  return { chartRef: info.chartRef, revision: info.revision, calculation, indicators }
}

export function readValues(chart: Chart, info: ChartInfo, evidence: IndicatorEvidence | undefined,
  input: Input<'indicator_values'>, asOfMs: number): Output<'indicator_values'> {
  const { chartRef, instanceId, fromMs, toMs } = input
  if (input.expectedRevision !== info.revision) throw new ApplicationError('VERSION_CONFLICT', '图格已变化')
  if (fromMs >= toMs) throw new ApplicationError('INVALID_ARGUMENT', '时间区间必须左闭右开且非空')
  const indicator = readIndicators(chart, info, evidence).indicators.find(i => i.instanceId === instanceId)
  if (!indicator) throw new ApplicationError('STALE_REF', '指标实例已移除')
  const result = evidence?.results.get(indicator.id)
  if (result && !sameMarket(result, info)) throw new ApplicationError('DATA_CHANGED', '指标来自其他市场')
  const intervals: Record<string, number> = { '1m': 60000, '5m': 300000, '15m': 900000, '1h': 3600000, '4h': 14400000, '1d': 86400000 }
  const interval = intervals[info.market.timeframe]
  if (!interval) throw new ApplicationError('UNSUPPORTED_TIMEFRAME', '无法判断收盘边界')
  const native = indicator.origin === 'native' ? chart.getIndicatorOutput(instanceId, { drawn: true })?.series : null
  const cache = result?.cached
  const index = new Map(cache?.barTimes.map((time, i) => [normalizeBarTime(time), i]))
  const rows: Output<'indicator_values'>['rows'] = []
  const bars = chart.getData()
  for (const [i, bar] of bars.entries()) {
    const timeMs = normalizeBarTime(bar.time)
    if (timeMs < fromMs || timeMs >= toMs || timeMs > asOfMs) continue
    if (rows.length >= pageSize) throw new ApplicationError('LIMIT_EXCEEDED', '请缩小至 300 根以内')
    const j = index.get(timeMs)
    const values: Record<string, number | null> = {}
    if (cache && j !== undefined) {
      for (const [key, series] of Object.entries(cache.series)) values[key] = series[j] ?? null
    } else if (native?.length === bars.length) {
      for (const [key, v] of Object.entries(native[i] ?? {})) if (v === null || typeof v === 'number') values[key] = v
    }
    const warmup = result && j !== undefined && j + 1 < result.lookback
    const state = Object.values(values).some(v => v !== null) ? 'value' : warmup ? 'warmup' : 'missing'
    rows.push({ timeMs, closed: timeMs + interval <= asOfMs, state, values })
  }
  return { chartRef, revision: info.revision, indicator, asOfMs, rows }
}

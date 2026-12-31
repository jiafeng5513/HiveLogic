import type { OHLCBar } from '@tradecanvas/chart'
import { ApplicationError, pageSize, type ChartInfo, type Input, type Output } from '../../../shared/application/contract'
import { copyBar, isClosed } from './chart'

type Snapshot = Omit<Output<'market_bars'>, 'nextCursor' | 'gapsBeforeMs'> & { bytes: number }
const maxBytes = 8 * 1024 * 1024

export class SnapshotStore {
  private cache = new Map<string, Snapshot>()
  clear() { this.cache.clear() }

  capture(info: ChartInfo, data: readonly OHLCBar[], input: Extract<Input<'market_bars'>, { chartRef: string }>, asOfMs: number) {
    if (!data.length) throw new ApplicationError('NOT_READY', '图格尚无行情')
    const { chartRef, market, revision } = info
    const intervalMs = market.timeframe === '1h' ? 3600000 : market.timeframe === '15m' ? 900000 : 0
    if (!intervalMs) throw new ApplicationError('UNSUPPORTED_TIMEFRAME', '当前支持 1h 和 15m')
    const { fromMs = 0, toMs = Infinity, closedOnly = true } = input
    if (fromMs >= toMs) throw new ApplicationError('INVALID_ARGUMENT', '时间区间必须左闭右开且非空')
    const bars: Snapshot['bars'] = []
    let previous = -1
    for (const item of data) {
      const bar = copyBar(item)
      if (!Number.isSafeInteger(bar.time) || bar.time <= previous || bar.time % intervalMs ||
          ![bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite) ||
          bar.volume < 0 || bar.low > Math.min(bar.open, bar.close) || bar.high < Math.max(bar.open, bar.close))
        throw new ApplicationError('INVALID_DATA', '行情时间或价格无效')
      previous = bar.time
      if (bar.time < fromMs || bar.time >= toMs || bar.time > asOfMs) continue
      const closed = isClosed(bar.time, intervalMs, asOfMs)
      if (closed || !closedOnly) bars.push({ ...bar, closed })
    }
    const snapshotRef = crypto.randomUUID()
    const bytes = new TextEncoder().encode(JSON.stringify(bars)).length
    if (bytes > maxBytes) throw new ApplicationError('LIMIT_EXCEEDED', '请缩小取样区间')
    let used = bytes
    for (const snapshot of this.cache.values()) used += snapshot.bytes
    for (const [key, snapshot] of this.cache) {
      if (this.cache.size < 16 && used <= maxBytes) break
      this.cache.delete(key)
      used -= snapshot.bytes
    }
    const coverage = bars.length ? { fromMs: bars[0].time, toMs: bars[bars.length - 1].time + intervalMs } : null
    this.cache.set(snapshotRef, { snapshotRef, chartRef, market, revision, asOfMs, intervalMs, closedOnly,
      fromMs: input.fromMs ?? null, toMs: input.toMs ?? null,
      source: 'loaded', timeUnit: 'ms', bars, total: bars.length, coverage, bytes })
    return this.page(snapshotRef)
  }

  private get(ref: string) {
    const entry = this.cache.get(ref)
    if (!entry) throw new ApplicationError('SNAPSHOT_EXPIRED', '快照已失效，请重新读取')
    return entry
  }

  page(ref: string, cursor = 0): Output<'market_bars'> {
    const { bars, bytes: _, ...meta } = this.get(ref)
    if (cursor && (cursor >= bars.length || cursor % pageSize))
      throw new ApplicationError('INVALID_ARGUMENT', '分页位置无效')
    const slice = bars.slice(cursor, cursor + pageSize)
    const gapsBeforeMs = slice.filter((bar, i) => cursor + i &&
      bar.time - bars[cursor + i - 1].time !== meta.intervalMs).map(bar => bar.time)
    return { ...meta, bars: slice, gapsBeforeMs, nextCursor: cursor + pageSize < bars.length ? cursor + pageSize : null }
  }

  find(ref: string, chartRef: string, time: number) {
    const snapshot = this.get(ref)
    if (snapshot.chartRef !== chartRef) throw new ApplicationError('STALE_REF', '快照与图格不匹配')
    const bar = snapshot.bars.find(row => row.time === time)
    if (!bar) throw new ApplicationError('BAR_NOT_LOADED', '快照中没有该 K 线')
    return bar
  }
}

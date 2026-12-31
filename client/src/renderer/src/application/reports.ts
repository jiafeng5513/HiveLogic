import { shallowReactive } from 'vue'
import type { Chart } from '@tradecanvas/chart'
import { STUDY_PAGE_SIZE, type StudyReport, type StudyPage, type StudyRequest } from '../../../shared/ipc'
import { ApplicationError, type Input, type Output } from '../../../shared/application/contract'
import { SnapshotStore } from './snapshots'
import type { ApplicationSession } from './session'
import { comparisonsFor, matchDecisions } from './decisions'
import { redact } from './redact'

type Entry = {
  id: string; report: StudyReport; request: StudyRequest; chart: Chart
  pinned(): boolean; stale(): boolean
}
export const reports = shallowReactive(new Map<string, Entry & {
  ref: string; snapshot: string | null; expired: boolean; dispose(): void
}>())
export function registerReport(entry: Entry) {
  const { id, chart, request } = entry
  const expire = () => { value.expired = true }
  const value = {
    ...entry, ref: crypto.randomUUID(), expired: false,
    snapshot: request.bars.length ? 'report-' + crypto.randomUUID() : null,
    dispose() {
      chart.off('symbolChange', expire)
      chart.off('timeframeChange', expire)
      reports.delete(id)
    }
  }
  chart.on('symbolChange', expire)
  chart.on('timeframeChange', expire)
  reports.set(id, value)
}

const labels = { up: '上涨', flat: '持平', down: '下跌', incomplete: '后续不足' }
const outcomes = Object.keys(labels) as (keyof typeof labels)[]
export async function queryRows(report: StudyReport, interval: number, input: Input<'study_query'>,
  page: (page: number) => Promise<StudyPage>) {
  const { table, checks = {}, outcome, cursor = 0, limit = 20 } = input
  const { decisionIndex: all, checkNames } = report
  if ((table !== 'decisions' && (outcome || Object.keys(checks).length)) ||
      Object.keys(checks).some(key => !checkNames.includes(key)))
    throw new ApplicationError('INVALID_ARGUMENT', '请使用决策表中已有的条件名')
  const tests = checkNames.map(name => !Object.hasOwn(checks, name) ? '' :
    checks[name] === null ? '-' : checks[name] ? '1' : '0')
  const comparisons = table === 'decisions' ? comparisonsFor(all, interval) : undefined
  if (outcome && !comparisons) throw new ApplicationError('INVALID_DATA', '报告没有收盘价，不能计算后续结果')
  const indices = table === 'decisions' ? matchDecisions(all, tests, comparisons, outcome && labels[outcome]) :
    Array.from({ length: table === 'fills' ? report.fillCount : report.tradeCount }, (_, i) => i)
  if (cursor > indices.length) throw new ApplicationError('INVALID_ARGUMENT', '游标超出结果集')
  const pages = new Map<number, Promise<StudyPage>>()
  const rows = await Promise.all(indices.slice(cursor, cursor + limit).map(async index => {
    const number = Math.floor(index / STUDY_PAGE_SIZE)
    if (!pages.has(number)) pages.set(number, page(number))
    const row = (await pages.get(number)!)[table][index % STUDY_PAGE_SIZE]
    if (!row) throw new ApplicationError('INVALID_DATA', '报告缺少明细')
    const record = JSON.parse(JSON.stringify(row, (_, v) => typeof v === 'string' ? redact(v).slice(0,512) : v))
    if (table !== 'decisions') return { index, record }
    const timeMs = all[index].time
    const c = comparisons?.get(timeMs)
    return { index, record, timeMs, barNumber: index + report.warmup + 1, close: c?.close ?? null,
      laterClose: c?.later ?? null, outcome: outcomes.find(key => labels[key] === c?.label) ?? null }
  }))
  return { table, rows, total: indices.length, nextCursor: cursor + rows.length < indices.length ? cursor + rows.length : null }
}

export class ReportAccess {
  private selected = new Set<string>()
  constructor(private session: ApplicationSession, private workspace: string) {}
  share(ids: string[]) {
    this.selected = new Set(ids.map(id => reports.get(id)?.ref).filter((v): v is string => !!v))
  }
  private sources() {
    return [...reports.values()].filter(e => this.selected.has(e.ref) && e.request.workspace === this.workspace)
  }
  private details(entry: ReturnType<ReportAccess['sources']>[number]): Output<'study_list'>['reports'][number] {
    const { report: r, request: s } = entry
    const info = entry.expired ? undefined : this.session.identify(entry.chart)
    const source = info && info.market.exchange === s.exchange && info.market.product === s.product &&
      info.market.symbol === s.symbol && info.market.timeframe === s.timeframe ? info : undefined
    return { reportRef: entry.ref, version: r.revision, strategy: redact(r.strategy),
      market: { symbol: s.symbol, exchange: s.exchange as 'binance' | 'okx', product: 'spot', timeframe: s.timeframe },
      chartRef: source?.chartRef ?? null, chartRevision: source?.revision ?? null,
      snapshotRef: source ? entry.snapshot : null, historyId: r.snapshotId ?? null,
      snapshotKind: source && entry.snapshot ? 'chart' : r.snapshotId ? 'history' : 'unavailable',
      pinned: entry.pinned(), stale: entry.stale(), checks: r.checkNames,
      tradeCount: r.tradeCount, decisionCount: r.decisionCount, fillCount: r.fillCount, warmup: r.warmup }
  }
  list() { return { researchAvailable: false, reports: this.sources().map(e => this.details(e)) } }
  private get(input: Input<'study_query'> | Input<'study_locate'>) {
    const entry = this.sources().find(e => e.ref === input.reportRef)
    if (!entry) throw new ApplicationError('REPORT_RELEASED', '报告未授权或已释放')
    if (entry.report.revision !== input.version) throw new ApplicationError('VERSION_CONFLICT', '报告版本不匹配')
    return entry
  }
  private source(input: Input<'study_query'> | Input<'study_locate'>) {
    const { reportRef, version, market, chartRef, chartRevision, snapshotRef, snapshotKind, historyId } = this.details(this.get(input))
    return { reportRef, version, market, chartRef, chartRevision, snapshotRef, snapshotKind, historyId }
  }
  // The report owns its original bars. Do not let a live snapshot outlive a released report.
  snapshot(ref: string, cursor = 0) {
    const entry = this.sources().find(e => e.snapshot === ref)
    if (!entry) throw new ApplicationError('SNAPSHOT_EXPIRED', '报告快照已释放')
    const source = this.details(entry)
    if (!source.chartRef || !source.chartRevision) throw new ApplicationError('STALE_REF', '来源图格已变化')
    if (cursor !== 0) throw new ApplicationError('INVALID_ARGUMENT', '图表报告至多 300 根')
    const info = this.session.identify(entry.chart)!
    const page = new SnapshotStore().capture(info, entry.request.bars, { chartRef: source.chartRef }, entry.request.asOfMs)
    return { ...page, source: 'report', snapshotRef: ref }
  }
  async query(input: Input<'study_query'>) {
    const e = this.get(input)
    const result = await queryRows(e.report, e.request.timeframe === '1h' ? 3600000 : 900000, input,
      n => window.api.studyPage(e.id, input.table, n).catch(() => {
        throw new ApplicationError('REPORT_RELEASED', '报告明细已释放')
      }))
    return { ...this.source(input), ...result }
  }
  locate(input: Input<'study_locate'>) {
    const e = this.get(input)
    const { signalTimeMs, target } = input
    const source = this.source(input)
    if (source.chartRef !== input.chartRef) throw new ApplicationError('STALE_REF', '来源图格已变更')
    if (!e.report.decisionIndex.some(d => d.time === signalTimeMs))
      throw new ApplicationError('BAR_NOT_LOADED', '报告中没有该确认时间')
    const time = target === 'signal' ? signalTimeMs : e.report.markers.find(f => f.signalTime === signalTimeMs)?.time
    if (time === undefined) throw new ApplicationError('NO_FILL', '该决策没有实际成交')
    const bar = e.request.bars.find(b => b.time === time)
    if (!bar) throw new ApplicationError('SNAPSHOT_EXPIRED', '缺少可核对的原始 K 线，不能定位')
    const hit = this.session.locateReport(input, e.chart, { ...bar, closed: true })
    return { ...source, ...hit, target, signalTimeMs }
  }
}

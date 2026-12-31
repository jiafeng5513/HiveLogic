import type { Chart, OHLCBar } from '@tradecanvas/chart'
import { tools, version, type ChartInfo, ApplicationError, type Input, type Output, type Permission,
  type Result, type SnapshotBar, type Tool } from '../../../shared/application/contract'
import type { ChartHostApi } from '../stores/chartHosts'
import type { ChartTab } from '../stores/tabs'
import { normalizeBarTime } from '../python/seriesCache'
import { cellMarket, chartBar, copyBar, revealBars, visibleRange } from './chart'
import { SnapshotStore } from './snapshots'

export interface ChartSource {
  tabs(): readonly ChartTab[]
  activeTab(): string | null
  host(tabId: string): ChartHostApi | undefined
}

type Binding = {
  host: ChartHostApi
  chart: Chart
  info: ChartInfo
  expired: boolean
  dispose(): void
}

function sameBar(bar: OHLCBar, saved: SnapshotBar) {
  const live = copyBar(bar)
  return live.time === saved.time && live.close === saved.close && live.open === saved.open &&
    live.high === saved.high && live.low === saved.low && live.volume === saved.volume
}

// One in-memory caller per workspace/window. No global instance or renderer bridge.
export class ApplicationSession {
  private epoch: number
  private serial = 0
  private bindings = new Map<string, Binding>()
  private tabs = new Map<string, string>()
  private snapshots = new SnapshotStore()
  private receipts = new Map<string, { args: string; data: Output<'chart_locate'> }>()
  private readonly grants: Set<Permission>
  private closed = false

  constructor(private readonly source: ChartSource, permissions: Permission[] = ['read'],
    private readonly now: () => number = Date.now,
    private readonly instanceId = crypto.randomUUID(), workspaceEpoch = 1) {
    this.epoch = workspaceEpoch
    this.grants = new Set(permissions)
  }

  resetWorkspace() {
    for (const binding of this.bindings.values()) binding.dispose()
    this.bindings.clear()
    this.tabs.clear()
    this.snapshots.clear()
    this.receipts.clear()
    this.epoch++
  }

  close() {
    this.closed = true
    this.resetWorkspace()
  }

  private bind(host: ChartHostApi, chart: Chart, info: ChartInfo): Binding {
    const expire = () => { binding.expired = true }
    const binding: Binding = { host, chart, info, expired: false, dispose() {
      chart.off('symbolChange', expire)
      chart.off('timeframeChange', expire)
    } }
    chart.on('symbolChange', expire)
    chart.on('timeframeChange', expire)
    return binding
  }

  private list(): Output<'chart_list'> {
    const charts: ChartInfo[] = []
    const live = new Set<string>()
    const tabs = this.source.tabs()
    let unmounted = 0
    for (const tab of tabs) {
      const host = this.source.host(tab.id)
      const count = host?.cellCount?.() ?? (host ? 1 : 0)
      if (!host || !count) { unmounted++; continue }
      const tabRef = this.tabs.get(tab.id) ?? crypto.randomUUID()
      this.tabs.set(tab.id, tabRef)
      for (let cell = 0; cell < count; cell++) {
        const widget = host.widgetAt?.(cell)
        const chart = host.widgetAt ? widget?.getChart() : host.getActiveChart?.()
        if (!chart || (widget && (!widget.getSymbol() || !widget.getTimeframe()))) {
          unmounted++
          continue
        }
        const market = cellMarket(tab, host, cell)
        const key = tabRef + ':' + cell
        live.add(key)
        let binding = this.bindings.get(key)
        if (!binding || binding.expired || binding.host !== host || binding.chart !== chart ||
            JSON.stringify(binding.info.market) !== JSON.stringify(market)) {
          binding?.dispose()
          binding = this.bind(host, chart, {
            chartRef: crypto.randomUUID(), tabRef, cell, market, revision: ++this.serial,
            active: false, ready: false, visible: null
          })
          this.bindings.set(key, binding)
        }
        const info = binding.info
        info.active = tab.id === this.source.activeTab() && (host.activeCell?.() ?? 0) === cell
        info.ready = chart.getData().length > 0 && (host.hasCurrentBars?.(cell) ?? true)
        info.visible = info.ready ? visibleRange(chart) : null
        charts.push(info)
      }
    }
    for (const [key, binding] of this.bindings) {
      if (!live.has(key)) { binding.dispose(); this.bindings.delete(key) }
    }
    for (const id of this.tabs.keys()) if (!tabs.some(tab => tab.id === id)) this.tabs.delete(id)
    return { charts, unmounted }
  }

  private resolve(ref: string) {
    this.list()
    for (const binding of this.bindings.values()) {
      if (binding.info.chartRef !== ref || binding.expired) continue
      if (!binding.info.ready) throw new ApplicationError('NOT_READY', '等待当前图格的行情')
      return binding
    }
    throw new ApplicationError('STALE_REF', '图格已关闭或变更，请重新查询')
  }

  private locate(input: Input<'chart_locate'>): Output<'chart_locate'> {
    const { chartRef, snapshotRef, timeMs, expectedRevision, requestId } = input
    const args = JSON.stringify(input)
    const receipt = this.receipts.get(requestId)
    if (receipt) {
      if (receipt.args !== args) throw new ApplicationError('REQUEST_CONFLICT', '请求号已用于其他参数')
      return receipt.data
    }
    if (this.receipts.size >= 1024) throw new ApplicationError('LIMIT_EXCEEDED', '请新建会话')
    const { chart, info } = this.resolve(chartRef)
    if (!info.active) throw new ApplicationError('NOT_READY', '请先激活目标图格')
    const saved = this.snapshots.find(snapshotRef, chartRef, timeMs)
    if (info.revision !== expectedRevision) throw new ApplicationError('VERSION_CONFLICT', '图格版本不一致')
    const bar = chartBar(chart, timeMs)
    if (!bar) throw new ApplicationError('BAR_NOT_LOADED', '目标 K 线尚未加载')
    if (!sameBar(bar, saved)) throw new ApplicationError('DATA_CHANGED', '目标 K 线已修订，请重新取样')
    const previousRange = visibleRange(chart)
    let hit: OHLCBar | undefined
    const read = ({ payload }: { payload: { bar?: OHLCBar } }) => { hit = payload.bar }
    chart.on('crosshairSync', read)
    try {
      if (!revealBars(chart, [timeMs])) throw new ApplicationError('BAR_NOT_LOADED', '目标已移出数据范围')
      // TradeCanvas emits once per slot. Clear first to verify repeat locations too.
      chart.setCrosshairTime(null)
      chart.setCrosshairTime(bar.time)
    } finally { chart.off('crosshairSync', read) }
    // A synchronous chart callback may have replaced the target.
    if (this.closed || !this.resolve(chartRef).info.active)
      throw new ApplicationError('STALE_REF', '定位期间目标已变更')
    const range = visibleRange(chart)
    if (!hit || !sameBar(hit, saved) || !range || range.from > timeMs || range.to < timeMs)
      throw new ApplicationError('NOT_READY', '图表未确认定位结果')
    const data: Output<'chart_locate'> = {
      chartRef, matchedTimeMs: normalizeBarTime(hit.time), close: hit.close, fixed: true,
      visible: true, range, previousRange
    }
    this.receipts.set(requestId, { args, data })
    return data
  }

  private run(name: Tool, args: unknown) {
    switch (name) {
      case 'app_context': {
        const active = this.list().charts.find(c => c.active)
        return { version, instanceId: this.instanceId, workspaceEpoch: this.epoch,
          activeChartRef: active?.chartRef ?? null, permissions: [...this.grants] }
      }
      case 'chart_list': return this.list()
      case 'market_bars': {
        const input = tools.market_bars.input.parse(args)
        if ('snapshotRef' in input) return this.snapshots.page(input.snapshotRef, input.cursor)
        const { chart, info } = this.resolve(input.chartRef)
        return this.snapshots.capture(info, chart.getData(), input, this.now())
      }
      case 'chart_locate': return this.locate(tools.chart_locate.input.parse(args))
    }
  }

  call<T extends Tool>(name: T, args: Input<T>): Result<T> {
    let requestId: string | undefined
    try {
      if (!Object.hasOwn(tools, name)) throw new ApplicationError('INVALID_ARGUMENT', '未知操作')
      const tool = tools[name]
      const input = tool.input.safeParse(args)
      if (!input.success) throw new ApplicationError('INVALID_ARGUMENT', '参数与接口定义不符')
      if ('requestId' in input.data) requestId = input.data.requestId
      if (this.closed || !this.grants.has('read') || !this.grants.has(tool.permission))
        throw new ApplicationError('PERMISSION_DENIED', '会话已关闭或没有操作权限')
      const result = tool.output.safeParse(this.run(name, input.data))
      if (!result.success) throw new ApplicationError('INVALID_DATA', '图表数据格式无效')
      return { ok: true, requestId, data: result.data as Output<T> }
    } catch (e) {
      const { code, message } = e instanceof ApplicationError ? e : new ApplicationError('NOT_READY', '图表暂不可用')
      return { ok: false, requestId, error: { code, message, retryable: code === 'NOT_READY' } }
    }
  }
}

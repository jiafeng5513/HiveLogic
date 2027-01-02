import type { Chart, OHLCBar } from '@tradecanvas/chart'
import { tools, version, type ChartInfo, ApplicationError, type Input, type Output, type Permission,
  type Result, type SnapshotBar, type Tool } from '../../../shared/application/contract'
import type { ChartHostApi } from '../stores/chartHosts'
import type { ChartTab } from '../stores/tabs'
import { normalizeBarTime } from '../python/seriesCache'
import { cellMarket, chartBar, copyBar, revealBars, visibleRange } from './chart'
import { readIndicators, readValues, type IndicatorEvidence } from './indicators'
import { SnapshotStore } from './snapshots'

export interface ChartSource {
  open?(market: Input<'chart_open'>['market']): string
  mount?(chart: Chart, drawings: Output<'drawing_apply'>['drawings']): () => boolean
  evidence?(chart: Chart): IndicatorEvidence
  tabs(): readonly ChartTab[]
  activeTab(): string | null
  host(tabId: string): ChartHostApi | undefined
}

type Binding = {
  host: ChartHostApi
  chart: Chart
  info: ChartInfo
  results: Map<string, { painted: Promise<boolean>; remove(): void }>
  layers: Map<string, { remove(): boolean; count: number }[]>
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
  private receipts = new Map<string, { args: string; data: unknown }>()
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
    const expire = () => {
      binding.expired = true
      for (const layers of binding.layers.values()) for (const layer of layers) {
        try { layer.remove() } catch { /* host already destroyed */ }
      }
      binding.layers.clear()
      for (const item of binding.results.values()) item.remove()
      binding.results.clear()
    }
    const binding: Binding = { host, chart, info, results: new Map(), layers: new Map(), expired: false, dispose() {
      expire()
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
            active: false, feed: 'loading', ready: false, visible: null
          })
          this.bindings.set(key, binding)
        }
        const info = binding.info
        info.active = tab.id === this.source.activeTab() && (host.activeCell?.() ?? 0) === cell
        info.ready = chart.getData().length > 0 && (host.hasCurrentBars?.(cell) ?? true)
        info.feed = info.ready ? 'ready' : host.feedState?.(cell) ?? 'loading'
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

  labTarget(target: {chartRef: string; expectedRevision: number; snapshotRef: string}) {
    const binding = this.resolve(target.chartRef)
    const page = this.snapshots.page(target.snapshotRef)
    if (page.chartRef !== target.chartRef || binding.info.revision !== target.expectedRevision ||
        page.revision !== target.expectedRevision)
      throw new ApplicationError('VERSION_CONFLICT', '快照与目标图格不匹配')
    const bars = new Map(binding.chart.getData().map(b => [normalizeBarTime(b.time), b]))
    for (const row of page.bars) {
      const actual = bars.get(row.time)
      if (!actual || !sameBar(actual, row)) throw new ApplicationError('DATA_CHANGED', '行情已变化，请重新取样')
    }
    return { binding, page }
  }

  identify(chart: Chart) {
    if (this.closed) return
    this.list()
    return [...this.bindings.values()].find(b => b.chart === chart && !b.expired)?.info
  }

  locateReport(input: Input<'study_locate'>, chart: Chart, saved: SnapshotBar) {
    if (this.closed || !this.grants.has('reports') || !this.grants.has('locate'))
      throw new ApplicationError('PERMISSION_DENIED', '未授权报告定位')
    if (this.identify(chart)?.chartRef !== input.chartRef) throw new ApplicationError('STALE_REF', '报告来源图格已变化')
    return this.reveal(input.chartRef, input.expectedRevision, saved.time, saved)
  }

  private locate(input: Input<'chart_locate'>): Output<'chart_locate'> {
    const { chartRef, snapshotRef, timeMs, expectedRevision } = input
    return this.reveal(chartRef, expectedRevision, timeMs, this.snapshots.find(snapshotRef, chartRef, timeMs))
  }

  private reveal(chartRef: string, expectedRevision: number, timeMs: number, saved: SnapshotBar) {
    const { chart, info } = this.resolve(chartRef)
    if (!info.active) throw new ApplicationError('NOT_READY', '请先激活目标图格')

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
      case 'chart_open': {
        const { market } = tools.chart_open.input.parse(args)
        const { exchange, product, symbol } = market
        if (exchange === 'okx' && (product === 'spot' ? !/^[A-Z0-9]+-[A-Z0-9]+$/.test(symbol) :
            !/^[A-Z0-9]+-[A-Z0-9]+-SWAP$/.test(symbol) || (product === 'coinm') !== symbol.endsWith('-USD-SWAP')))
          throw new ApplicationError('INVALID_ARGUMENT', 'OKX 品种与产品不匹配')
        if (!this.source.open) throw new ApplicationError('NOT_READY', '当前环境不能开图')
        const tab = this.source.open(market)
        const tabRef = this.tabs.get(tab) ?? crypto.randomUUID()
        this.tabs.set(tab, tabRef)
        return { tabRef, market, state: 'created' }
      }
      case 'drawing_apply':
      case 'drawing_clear': {
        const input = tools[name].input.parse(args)
        const { chartRef, taskId, expectedRevision } = input
        const { chart, info, layers } = this.resolve(chartRef)
        if (expectedRevision !== info.revision) throw new ApplicationError('VERSION_CONFLICT', '图格已变化')
        const owned = layers.get(taskId) ?? []
        if (name === 'drawing_clear') {
          let removed = 0
          for (const layer of owned) if (layer.remove()) removed += layer.count
          layers.delete(taskId)
          return { chartRef, taskId, removed }
        }
        if (!this.source.mount) throw new ApplicationError('NOT_READY', '无法挂载图层')
        const count = [...layers.values()].flat().reduce((n, x) => n + x.count, 0)
        const batch = tools.drawing_apply.input.parse(args).drawings
        if (count + batch.length > 64) throw new ApplicationError('LIMIT_EXCEEDED', '请先清理标注')
        const drawings = batch.map(d => {
          const [a, b] = d.anchors
          if (a.timeMs === b.timeMs || (d.kind === 'rectangle' && a.price === b.price))
            throw new ApplicationError('INVALID_ARGUMENT', '锚点不能重合或构成零面积框')
          for (const point of d.anchors) if (!chartBar(chart, point.timeMs))
            throw new ApplicationError('BAR_NOT_LOADED', '锚点时间必须精确对应已加载的 K 线')
          return { ...d, id: crypto.randomUUID() }
        })
        const remove = this.source.mount(chart, drawings)
        layers.set(taskId, [...owned, { remove, count: drawings.length }])
        return { chartRef, taskId, drawings }
      }
      case 'indicator_list': {
        const { chartRef } = tools.indicator_list.input.parse(args)
        const { chart, info } = this.resolve(chartRef)
        return readIndicators(chart, info, this.source.evidence?.(chart))
      }
      case 'indicator_values': {
        const input = tools.indicator_values.input.parse(args)
        const { chart, info } = this.resolve(input.chartRef)
        return readValues(chart, info, this.source.evidence?.(chart), input, this.now())
      }
      case 'market_bars': {
        const input = tools.market_bars.input.parse(args)
        if ('snapshotRef' in input) return this.snapshots.page(input.snapshotRef, input.cursor)
        const { chart, info } = this.resolve(input.chartRef)
        return this.snapshots.capture(info, chart.getData(), input, this.now())
      }
      case 'chart_locate': return this.locate(tools.chart_locate.input.parse(args))
      default: throw new ApplicationError('NOT_READY', '需要工作台上下文')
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
      const key = JSON.stringify([name, input.data])
      const receipt = requestId && this.receipts.get(requestId)
      if (receipt && receipt.args !== key) throw new ApplicationError('REQUEST_CONFLICT', '请求号已用于其他参数')
      if (requestId && !receipt && this.receipts.size >= 1024)
        throw new ApplicationError('LIMIT_EXCEEDED', '请新建会话')
      const data = receipt ? receipt.data : this.run(name, input.data)
      const result = tool.output.safeParse(data)
      if (!result.success) throw new ApplicationError('INVALID_DATA', '图表数据格式无效')
      if (requestId && !receipt) this.receipts.set(requestId, { args: key, data })
      return { ok: true, requestId, data: result.data as Output<T> }
    } catch (e) {
      const { code, message } = e instanceof ApplicationError ? e : new ApplicationError('NOT_READY', '图表暂不可用')
      return { ok: false, requestId, error: { code, message, retryable: code === 'NOT_READY' } }
    }
  }
}

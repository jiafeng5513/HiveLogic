import { basename } from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { build } from 'esbuild'
import { z } from 'zod'

const bundle = await build({
  entryPoints: ['src/renderer/src/application/session.ts', 'src/shared/application/contract.ts'],
  outdir: 'unused', bundle: true, platform: 'node', format: 'esm', write: false
})
const load = name => import('data:text/javascript;base64,' +
  Buffer.from(bundle.outputFiles.find(f => basename(f.path) === name + '.js').contents).toString('base64'))
const { ApplicationSession } = await load('session')
const { tools } = await load('contract')
const start = Date.UTC(2024, 0, 1)
const hour = 3600000
const at = i => start + i * hour
const bar = i => ({ time: at(i), open: 100, high: 110, low: 90, close: 105, volume: 20 })
class Chart extends EventEmitter {
  data = Array.from({ length: 80 }, (_, i) => bar(i))
  symbol = 'BTCUSDT'
  tf = '1h'
  moves = []
  range = { from: at(0), to: at(8) }
  getVisibleTimeRange() { return this.range }
  getData() { return this.data }
  getChart() { return this }
  getSymbol() { return this.symbol }
  getTimeframe() { return this.tf }
  goToTime(t) { this.moves.push(t); this.range = { from: t - hour, to: t + hour } }
  setCrosshairTime(t) {
    const bar = this.data.find(b => b.time === t)
    this.emit('crosshairSync', { payload: { bar } })
  }
}

function fixture(t, grants = ['read', 'locate'], services = {}) {
  const cells = [new Chart(), new Chart()]
  const host = { cellCount: () => cells.length, widgetAt: i => cells[i], activeCell: () => f.cell }
  const tab = { id: 'spot', symbol: 'wrong', exchange: 'binance', product: 'spot', timeframe: '15m' }
  const f = { cell: 0, cells, tabs: [tab], hosts: { spot: host }, now: at(80) }
  const api = new ApplicationSession({ ...services, tabs: () => f.tabs, host: id => f.hosts[id], activeTab: () => 'spot' },
    grants, () => f.now)
  t.after(() => api.close())
  const call = (name, input = {}) => api.call(name, input)
  const list = () => call('chart_list').data.charts
  const ref = list()[0].chartRef
  const take = (opts = {}) => call('market_bars', { chartRef: ref, ...opts }).data
  const locate = (s, input = {}) => call('chart_locate', { chartRef: ref, snapshotRef: s.snapshotRef,
    expectedRevision: s.revision, timeMs: at(60), requestId: 'one', ...input })
  return { f, api, call, list, ref, take, locate, chart: cells[0] }
}

test('twenty-one schemas export JSON, reject unknown fields, and do not expose chart internals', t => {
  const { call, ref } = fixture(t)
  assert.equal(Object.keys(tools).length, 21)
  for (const tool of Object.values(tools)) {
    assert.ok(z.toJSONSchema(tool.input))
    assert.ok(z.toJSONSchema(tool.output))
  }
  for (const args of [{}, { chartRef: ref, snapshotRef: 'x' }, { chartRef: ref, path: '/' },
    { chartRef: ref, fromMs: 1, toMs: 1 }, { chartRef: ref, fromMs: -1 }])
    assert.equal(call('market_bars', args).error.code, 'INVALID_ARGUMENT')
  assert.equal(call('__proto__').error.code, 'INVALID_ARGUMENT')
  assert.ok(!JSON.stringify(call('chart_list')).includes('moves'))
})

test('same symbol across products, focus and tab reorder preserve identity', t => {
  const { f, list, ref, call, chart } = fixture(t)
  f.tabs.push({ ...f.tabs[0], product: 'usdm', id: 'swap' }, { ...f.tabs[0], id: 'sleep' })
  f.hosts.swap = { getActiveChart: () => newChart }
  const newChart = new Chart()
  f.cells[1].symbol = 'ETHUSDT'
  f.cells[1].tf = '15m'
  const rows = list()
  assert.equal(call('chart_list').data.unmounted, 1)
  assert.deepEqual(rows.map(r => [r.market.symbol, r.market.timeframe, r.market.product]),
    [['BTCUSDT', '1h', 'spot'], ['ETHUSDT', '15m', 'spot'], ['BTCUSDT', '15m', 'usdm']])
  assert.equal(new Set(rows.map(r => r.chartRef)).size, 3)
  f.cell = 1
  f.tabs.reverse()
  assert.equal(call('app_context').data.activeChartRef, rows[1].chartRef)
  assert.equal(list()[1].chartRef, ref)
  assert.equal(chart.listenerCount('symbolChange'), 1)
})

test('period changes, cell reuse, host remount, workspace switch and close invalidate old targets', t => {
  const { f, api, call, chart, ref, take, list } = fixture(t)
  const { snapshotRef } = take()
  chart.emit('timeframeChange')
  assert.equal(call('market_bars', { chartRef: ref }).error.code, 'STALE_REF')
  const before = list()[0].chartRef
  f.cells[0] = new Chart()
  assert.notEqual(list()[0].chartRef, before)
  assert.equal(chart.listenerCount('timeframeChange'), 0)
  const remount = list()[0].chartRef
  f.hosts.spot = { ...f.hosts.spot }
  assert.notEqual(list()[0].chartRef, remount)
  const latest = list()[0].chartRef
  api.resetWorkspace()
  assert.equal(call('market_bars', { chartRef: latest }).error.code, 'STALE_REF')
  assert.equal(call('market_bars', { snapshotRef }).error.code, 'SNAPSHOT_EXPIRED')
  api.close()
  assert.equal(call('chart_list').error.code, 'PERMISSION_DENIED')
  assert.equal(f.cells[0].listenerCount('symbolChange'), 0)
})

test('snapshot cutoff, half-open range, gaps, bounded pagination and immutable reread', t => {
  const { f, call, take, chart } = fixture(t)
  f.now = at(304) - 1
  chart.data = Array.from({ length: 305 }, (_, i) => bar(i)).filter(b => b.time !== at(300))
  const snap = take()
  assert.equal(snap.total, 302)
  assert.equal(snap.nextCursor, 300)
  assert.deepEqual(snap.coverage, { fromMs: start, toMs: at(303) })
  const read = cursor => call('market_bars', { snapshotRef: snap.snapshotRef, cursor })
  assert.deepEqual(read(300).data.gapsBeforeMs, [at(301)])
  assert.equal(read(300).data.nextCursor, null)
  assert.equal(read(1).error.code, 'INVALID_ARGUMENT')
  assert.equal(take({ closedOnly: false }).total, 303)
  assert.equal(take({ fromMs: at(303), closedOnly: false }).bars[0].closed, false)
  f.now++
  assert.equal(take({ fromMs: at(303), toMs: at(304) }).total, 1)
  assert.equal(take({ toMs: start }).coverage, null)
  snap.bars[0].close = 0
  chart.data[0].close = 92
  assert.equal(read(0).data.bars[0].close, 105)
  for (let i = 0; i < 16; i++) take()
  assert.equal(read(0).error.code, 'SNAPSHOT_EXPIRED')
})

test('strict lookup, seconds on host, replay protection and actual cursor verification', t => {
  const { chart, take, locate } = fixture(t)
  chart.data.forEach(b => { b.time /= 1000 })
  const s = take()
  const result = locate(s)
  assert.equal(result.data.matchedTimeMs, at(60))
  assert.deepEqual(locate(s), result)
  assert.deepEqual(chart.moves, [at(60) / 1000])
  assert.equal(locate(s, { timeMs: at(61) }).error.code, 'REQUEST_CONFLICT')
  chart.setCrosshairTime = () => chart.emit('crosshairSync', { payload: { bar: chart.data[61] } })
  assert.equal(locate(s, { requestId: 'wrong' }).error.code, 'NOT_READY')
  assert.equal(chart.listenerCount('crosshairSync'), 0)
})

test('no movement on missing, revised, mismatched or inactive targets', t => {
  const { f, take, chart, locate, list } = fixture(t)
  const s = take()
  assert.equal(locate(s, { timeMs: at(60) + 1 }).error.code, 'BAR_NOT_LOADED')
  assert.equal(locate(s, { expectedRevision: s.revision + 1 }).error.code, 'VERSION_CONFLICT')
  f.cell = 1
  assert.equal(locate(s).error.code, 'NOT_READY')
  assert.equal(locate(s, { chartRef: list()[1].chartRef }).error.code, 'STALE_REF')
  f.cell = 0
  chart.data[60].volume++
  assert.equal(locate(s).error.code, 'DATA_CHANGED')
  chart.data.splice(60, 1)
  assert.equal(locate(s).error.code, 'BAR_NOT_LOADED')
  assert.deepEqual(chart.moves, [])
})

test('read-only cannot move and invalid series cannot become evidence', t => {
  const { locate, take, chart, call, ref } = fixture(t, ['read'])
  assert.equal(locate(take()).error.code, 'PERMISSION_DENIED')
  chart.data[5].close = NaN
  assert.equal(call('market_bars', { chartRef: ref }).error.code, 'INVALID_DATA')
  chart.data = []
  assert.equal(call('market_bars', { chartRef: ref }).error.code, 'NOT_READY')
})

test('a newly selected symbol cannot read the previous stream while loading', t => {
  const { chart, f, call, list, ref } = fixture(t)
  chart.symbol = 'ETHUSDT'
  f.hosts.spot.hasCurrentBars = () => false
  const next = list()[0]
  assert.notEqual(next.chartRef, ref)
  assert.equal(next.ready, false)
  assert.equal(next.visible, null)
  assert.equal(call('market_bars', { chartRef: ref }).error.code, 'STALE_REF')
  assert.equal(call('market_bars', { chartRef: next.chartRef }).error.code, 'NOT_READY')
  chart.data = [bar(1)]
  f.hosts.spot.hasCurrentBars = () => true
  assert.equal(call('market_bars', { chartRef: next.chartRef }).data.total, 1)
})

test('unidentified cell never borrows the active market, and replacement during locate invalidates the hit', t => {
  const { chart, f, list, take, locate } = fixture(t)
  f.cells[1].symbol = ''
  assert.deepEqual(list().map(c => c.cell), [0])
  chart.once('crosshairSync', () => { f.cells[0] = new Chart() })
  assert.equal(locate(take()).error.code, 'STALE_REF')
})

test('single host, sub-hour boundary, unsupported intervals and listener cleanup', t => {
  const { chart, f, call, list, api } = fixture(t)
  f.hosts.spot = { getActiveChart: () => chart }
  assert.equal(list().length, 1)
  f.now = start + 900000
  chart.data = [bar(0), { ...bar(1), time: f.now }]
  const ref = list()[0].chartRef
  assert.equal(call('market_bars', { chartRef: ref }).data.total, 1)
  f.tabs[0].timeframe = '1d'
  assert.equal(call('market_bars', { chartRef: list()[0].chartRef }).error.code, 'UNSUPPORTED_TIMEFRAME')
  for (let i = 0; i < 20; i++) {
    list()
    api.resetWorkspace()
    assert.equal(chart.listenerCount('symbolChange'), 0)
    assert.equal(chart.listenerCount('timeframeChange'), 0)
  }
})

test('open is permissioned, creates a new tab once, and reports feed phases independently', t => {
  let opens = 0
  const market = { exchange: 'okx', product: 'spot', symbol: 'ETH-USDT', timeframe: '15m' }
  const args = { market, requestId: 'open' }
  const services = { open(m) {
    opens++
    f.tabs.push({ ...m, id: 'new' })
    return 'new'
  } }
  const { f, call, list, ref } = fixture(t, ['read','open'], services)
  assert.equal(fixture(t, ['read'], services).call('chart_open', args).error.code, 'PERMISSION_DENIED')
  assert.equal(call('chart_open', { ...args, market: { ...market, symbol: '../bad' } }).error.code, 'INVALID_ARGUMENT')
  const result = call('chart_open', args)
  assert.equal(result.data.state, 'created')
  assert.deepEqual(call('chart_open', args), result)
  assert.equal(opens, 1)
  assert.equal(list()[0].chartRef, ref)
  assert.equal(call('chart_list').data.unmounted, 1)
  const host = new Chart()
  host.symbol = market.symbol
  host.tf = market.timeframe
  host.data = []
  for (const state of ['loading','empty','error']) {
    f.hosts.new = { widgetAt: () => host, feedState: () => state }
    const row = list().at(-1)
    assert.equal(row.tabRef, result.data.tabRef)
    assert.equal(row.feed, state)
    assert.equal(row.ready, false)
  }
  host.data = [bar(1)]
  assert.equal(list().at(-1).feed, 'ready')
})

test('drawing batches are atomic, scoped, idempotent and expire with the market or session', t => {
  const active = new Set()
  const { call, api, chart, ref, list } = fixture(t, ['read','annotate'], {
    mount(c, batch) { assert.equal(c, chart); active.add(batch); return () => active.delete(batch) }
  })
  const args = { chartRef: ref, expectedRevision: list()[0].revision, taskId: 'task', requestId: 'first' }
  const line = { kind: 'line', anchors: [{ timeMs: at(0), price: 99 }, { timeMs: at(1), price: 101 }] }
  const bad = { ...line, anchors: [line.anchors[0], { timeMs: at(1)+1, price: 100 }] }
  const marks = { ...args, drawings: [line, { ...line, kind: 'rectangle' }] }
  assert.equal(call('drawing_apply', { ...args, drawings: [line,bad] }).error.code, 'BAR_NOT_LOADED')
  assert.equal(active.size, 0)
  const result = call('drawing_apply', marks)
  assert.equal(result.data.drawings.length, 2)
  assert.deepEqual(call('drawing_apply', marks), result)
  assert.equal(active.size, 1)
  assert.equal(call('drawing_clear', args).error.code, 'REQUEST_CONFLICT')
  const clear = id => call('drawing_clear', { ...args, requestId: id })
  call('drawing_apply', { ...marks, requestId: 'second', taskId: 'other' })
  assert.equal(clear('clear').data.removed, 2)
  assert.equal(clear('again').data.removed, 0)
  assert.equal(active.size, 1)
  chart.emit('symbolChange')
  assert.equal(active.size, 0)
  assert.equal(clear('expired').error.code, 'STALE_REF')
  const next = list()[0]
  call('drawing_apply', { ...marks, requestId: 'third', chartRef: next.chartRef, expectedRevision: next.revision })
  assert.equal(active.size, 1)
  api.close()
  assert.equal(active.size, 0)
})

test('Python evidence retains stale values with exact timestamps, no cross-market reuse or recompute', t => {
  const evidence = { results: new Map(), failures: new Set(), enabled: new Set(['demo']), epoch: 1 }
  const { chart, f, call, ref, list } = fixture(t, ['read','indicators'], { evidence: () => evidence })
  const args = { chartRef: ref, expectedRevision: list()[0].revision, instanceId: 'one', fromMs: at(0), toMs: at(5) }
  chart.getActiveIndicators = () => [{ instanceId: 'one', id: 'demo', descriptor: { name: 'SMA' }, shown: true,
    params: { length: 2, _rev: 3, secret: 'hidden', file: '/tmp/a' } }]
  const status = () => call('indicator_list', { chartRef: ref }).data
  assert.equal(status().calculation, 'pending')
  const cached = { bars: structuredClone(chart.data), barTimes: [at(0),at(1),at(3)], series: { sma: [null,102,103] },
    symbol: chart.symbol, timeframe: '1h', updatedAt: at(4) }
  evidence.results.set('demo', { cached, exchange: 'binance', product: 'spot', lookback: 2, revision: 'v1', epoch: 1, inputs: { length: 2 } })
  f.now = at(4)-1
  const values = () => call('indicator_values', args)
  const { rows, indicator } = values().data
  assert.deepEqual(indicator.params, { length: 2 })
  assert.deepEqual(rows.map(r => r.state), ['warmup','value','missing','value'])
  assert.equal(rows[3].closed, false)
  assert.equal(rows[3].values.sma, 103)
  chart.data[2].close++
  assert.equal(status().calculation, 'stale')
  evidence.failures.add('demo')
  assert.equal(values().data.indicator.status, 'failed')
  assert.equal(values().data.indicator.retained, true)
  cached.symbol = 'ETHUSDT'
  assert.equal(values().error.code, 'DATA_CHANGED')
})

test('native indicator reads only the already drawn series', t => {
  const { chart, call, ref, list } = fixture(t, ['read','indicators'])
  chart.getActiveIndicators = () => [{ instanceId: 'two', id: 'ma', descriptor: { name: 'MA' }, shown: true, params: { period: 3 } }]
  chart.getIndicatorOutput = (id, mode) => {
    assert.deepEqual(mode, { drawn: true })
    return { series: chart.data.map((_, i) => ({ value: i })) }
  }
  const args = { chartRef: ref, expectedRevision: list()[0].revision, instanceId: 'two', fromMs: at(3), toMs: at(4) }
  assert.equal(call('indicator_values', args).data.rows[0].values.value, 3)
  assert.equal(call('indicator_values', { ...args, expectedRevision: 999 }).error.code, 'VERSION_CONFLICT')
})

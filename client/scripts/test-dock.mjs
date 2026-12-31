import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'

// Exercise the real Vue components without starting the macOS window server.
// The chart and desktop bridge are test doubles. jsdom has no layout engine.
test('bottom dock preserves the running study, selection and preferred height', async (t) => {
  const dom = new JSDOM('<div id="app"></div>')
  const { window } = dom
  const { document } = window
  let resize
  class ResizeObserver {
    constructor(callback) {
      resize = height => callback([{ contentRect: { height } }])
    }
    observe() { resize(800) }
    disconnect() {}
  }
  Object.assign(globalThis, { window, document, Document: window.Document, ShadowRoot: window.ShadowRoot, ResizeObserver, Element: window.Element, SVGElement: window.SVGElement })
  t.after(() => window.close())

  const mocks = {
    tabs: `import { reactive, computed, ref } from 'vue'
      const state = reactive({ activeTabId: '1', tabs: ['BTC-USDT','ETH-USDT'].map((symbol,i) => ({
        kind:'chart', id:String(i+1), symbol, exchange:'okx', product:'spot', timeframe:'1h'
      })) })
      export const tabsStore = window.tabs = {
        state, activeTab: computed(() => state.tabs.find(t => t.id === state.activeTabId)),
        chartTabs: computed(() => state.tabs), setActive(id) { state.activeTabId = id },
        openChartTab(symbol, options) {
          state.tabs.push({ ...options, symbol, id:'3', kind:'chart' })
          return state.activeTabId = '3'
        }
      }
      window.cell = ref(0)`,
    workspace: "import { ref } from 'vue'; export const workspaceStore = { workspacePath: window.workspace = ref('demo'), state: { strategies: ['breakout.py','plain.py'].map(name=>({name,path:name})) } }",
    chartHosts: `export const chartHosts = { get: id => ({
      getActiveChart: () => id === '2' ? window.eth : window.chart,
      activeCell: () => window.cell.value, activateCell: i => window.cell.value = i,
      widgetAt: () => ({ getSymbol: () => id === '2' ? 'ETH-USDT' : 'BTC-USDT', getTimeframe: () => '1h' })
    }) }`
  }
  const result = await build({
    configFile: false, logLevel: 'error', publicDir: false,
    plugins: [vue(), {
      name: 'dock-fixtures', enforce: 'pre',
      resolveId(id) {
        if (id === '@shared/ipc') return resolve('src/shared/ipc.ts')
        if (id === 'dock-test' || id.endsWith('/dock-test') || id.endsWith('\\dock-test')) return '\0dock-test'
        const name = id.split('/').pop()
        if (Object.hasOwn(mocks, name)) return '\0' + name
      },
      load(id) {
        if (id === '\0dock-test') return `
          import { createApp, nextTick, h, ref } from 'vue'
          import Config from '/src/renderer/src/components/StudyConfigDock.vue'
          import { leftDockStore } from '/src/renderer/src/stores/leftDock.ts'
          window.leftDock = leftDockStore
          import Dock from '/src/renderer/src/components/dock/BottomDock.vue'
          import { studyRequest } from '/src/renderer/src/stores/study.ts'
          import * as placement from '/src/renderer/src/components/dock/placement'
          import * as prefs from '/src/renderer/src/stores/dockLayout'
          window.prefs = prefs
          window.placement = placement
          export { nextTick, studyRequest }
          window.configVisible = ref(true)
          export const app = createApp({ render: () => [h(Dock), window.configVisible.value && h(Config)] })
        `
        if (id.startsWith('\0')) return mocks[id.slice(1)]
      }
    }],
    build: { write: false, minify: false, lib: { entry: 'dock-test', formats: ['es'] } }
  })
  const chunk = [result].flat()[0].output.find(item => item.isEntry)
  const { app, nextTick, studyRequest } = await import('data:text/javascript;base64,' + Buffer.from(chunk.code).toString('base64'))
  const times = Array.from({ length: 10 }, (_, i) => Date.UTC(2025, 0, 1, i))
  let located, runs = 0
  const crosshair = new Set()
  let mirrored
  function hover(time) {
    for (const callback of crosshair) callback({ payload: { time } })
  }
  function bindFillChart(chart) {
    const plugins = new Map()
    chart.plugins = {
      register(plugin) { plugins.set(plugin.plugin.descriptor.id, plugin) },
      unregister(key) { plugins.delete(String(key).replace(/^overlay:/, '')) }
    }
    chart.requestRender = () => {}
    chart.strategyLines = () => [...plugins.keys()].filter(id => id.startsWith('study-lines-'))
    chart.fillMarks = () => plugins.get('study-fill-markers')?.marks ?? []
    return chart
  }
  window.chart = bindFillChart({
    on(event, callback) {
      if (event === 'crosshairMove') crosshair.add(callback)
      else assert.ok(['symbolChange','timeframeChange'].includes(event))
    },
    off(event, callback) {
      if (event === 'crosshairMove') crosshair.delete(callback)
      else assert.ok(['symbolChange','timeframeChange'].includes(event))
    },
    setCrosshairTime(time) { mirrored = time },
    setCrosshairPosition() {},
    formatPrice: price => String(price),
    getData: () => times.map(time => ({ time })),
    getSymbol: () => 'BTC-USDT',
    getEffectiveTimeZone: () => 480,
    goToTime(time) { located = time },
    getVisibleTimeRange() { return { from: times[0], to: times[times.length - 1] } },
    setVisibleRange() {},
    isAutoScale() { return true },
    setAutoScale() {}
  })
  window.eth = bindFillChart({ ...window.chart, getSymbol: () => 'ETH-USDT' })
  const markers = {
    get size() { return window.chart.fillMarks().length },
    values() { return window.chart.fillMarks() }
  }
  const ethMarkers = { get size() { return window.eth.fillMarks().length } }
  const trades = [4, 7].map(i => ({
    entrySignalTime: times[i-1], exitSignalTime: times[i],
    entryReason: '入场原因', exitReason: '出场原因',
    entryTime: times[i], exitTime: times[i + 1], entry: '100', exit: '102',
    bars: 1, fees: '0', pnl: '2', returnRate: '0.02'
  }))
  let withLines = false
  const listeners = new Set()
  const progress = new Set()
  const released = []
  const markersFor = rows => rows.flatMap(t => [
    { time: t.entryTime, side: 'buy', signalTime: t.entrySignalTime, price: t.entry },
    { time: t.exitTime, side: 'sell', signalTime: t.exitSignalTime, price: t.exit }
  ])
  window.api = {
    onStudyProgress(fn) { progress.add(fn); return () => progress.delete(fn) },
    releaseStudy(id) { released.push(id) },
    async studyPage() { return { trades, fills: markersFor(trades) } },
    onIndicatorFileChanged(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    async describeStrategy(_, strategy) {
      return strategy === 'breakout.py'
        ? { revision: 'test', warmup: 'period', fields: { period: { default: 3, kind: 'int' } } }
        : { revision: 'test', warmup: 0, fields: {} }
    },
    async pythonStudy({ strategy, warmup, inputs, sizing = {} } = { strategy: 'breakout.py', warmup: 3 }) {
      runs++
      return {
        defaultSize: { source: 'default', kind: Object.keys(sizing)[0] ?? 'full',
          value: String(Object.values(sizing)[0] ?? '') },
        revision: 'test', equity: '104', strategy, warmup, inputs,
        runtime: { strategyPath: '/strategies/' + strategy, python: '3.12', interpreter: '/bin/python',
          platform: 'darwin', sdk: '0.3.0', firstBar: times[0] },
        decisionIndex: [{ time: times[3], states: '0-' }, { time: times[4], states: '11' }, { time: times[6], states: '--' }],
        decisionCount: 3, checkNames: ['突破', '放量'], observationNames: ['前高'],
        tradeCount: trades.length, fillCount: trades.length * 2,
        performance: { initial: '100', openTime: null, peakTime: null, troughTime: null,
          net: '4', realized: '4', unrealized: '0', returnRate: '0.04', benchmark: '0.02',
          maxDrawdown: '0', drawdownAmount: '0', avgBars: '1', avgWin: '2', avgLoss: null,
          fees: '0', slipCost: '0', feeRate: '0', slippage: '0', profitFactor: null, payoff: null,
          wins: 2, losses: 0, flat: 0, winRate: '1',
          curve: [{ time: times[9], equity: '104', drawdown: '0' }] },
        lines: withLines && strategy === 'breakout.py'
          ? [{name:'前高', values:[101,102,103], colors:[]}] : undefined,
        markers: markersFor(trades)
      }
    }
  }
  const q = selector => document.querySelector(selector)
  const click = async selector => { q(selector).click(); await new Promise(resolve => setImmediate(resolve)) }
  const errors = []
  app.config.errorHandler = err => errors.push(String(err))
  app.mount('#app')
  t.after(() => app.unmount())
  studyRequest.value = { strategy: 'breakout.py' }
  await nextTick()
  await nextTick()
  await nextTick()
  assert.equal(markers.size, 4)
  await click('nav button:nth-child(2)')
  q('.handle').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp' }))
  await nextTick()
  const preferred = q('.reserve').style.height
  resize(400)
  await nextTick()
  assert.notEqual(q('.reserve').style.height, preferred)
  resize(800)
  await nextTick()
  assert.equal(q('.reserve').style.height, preferred)
  const savedHeight = window.prefs.exportDockLayout('demo').height
  assert.equal(preferred, savedHeight + 'px')
  window.prefs.hydrateDockLayout({ height: savedHeight })
  resize(300)
  await nextTick()
  assert.equal(window.prefs.exportDockLayout('demo').height, savedHeight)
  resize(800)
  await nextTick()
  assert.equal(q('.reserve').style.height, preferred)
  await click('[title="最大化面板"]')
  assert.ok(q('.maximized'))
  await click('.trade:nth-child(2) button')
  assert.equal(q('.maximized'), null)
  assert.equal(located, times[8])
  assert.deepEqual([...markers.values()].map(m => m.label), ['#2 买', '#2 卖'])
  const study = q('.study')
  const moveMain = () => q('select[title="移至主标签页"]').dispatchEvent(new window.Event('change'))
  moveMain()
  await nextTick()
  const { documents, activeDocument, activateDocument, dropAt, startTransfer } = window.placement
  const main = documents.get(activeDocument.value)
  assert.ok(main)
  assert.equal(q('#report-main .study'), study)
  assert.equal(q('#study-body .study'), null)
  assert.ok(q('.trade.focused'))
  await click('.trade:nth-child(1) button')
  assert.equal(activeDocument.value, '')
  assert.equal(located, times[5])
  assert.equal(markers.size, 2)
  activateDocument(main.id)
  await nextTick()
  const dragEvent = { dataTransfer: { setData() {} } }
  startTransfer(dragEvent, 'bottom', main.restore)
  dropAt('right')
  assert.equal(activeDocument.value, main.id)
  startTransfer(dragEvent, 'bottom', main.restore)
  document.dispatchEvent(new window.Event('dragend'))
  dropAt('bottom')
  assert.equal(activeDocument.value, main.id)
  startTransfer(dragEvent, 'bottom', main.restore)
  dropAt('bottom')
  await nextTick()
  assert.equal(q('#study-body .study'), study)
  assert.equal(documents.size, 0)
  assert.equal(runs, 1)
  await click('[title="折叠底部面板"]')
  assert.equal(q('#study-body').style.display, 'none')
  await click('[title="展开底部面板"]')
  assert.ok(q('.trade.focused'))
  assert.equal(runs, 1)
  await click('.focus-label + button')
  assert.equal(markers.size, 4)
  const switchTo = async id => { window.tabs.setActive(id); await nextTick() }
  const open = async (strategy = 'breakout.py') => {
    studyRequest.value = { strategy }
    await new Promise(resolve => setImmediate(resolve))
  }
  const active = () => [...document.querySelectorAll('.study')].find(el => el.style.display !== 'none')
  await switchTo('2')
  assert.equal(markers.size, 0)
  assert.equal(active(), undefined)
  await switchTo('1')
  assert.ok(active().querySelector('.trade'))
  assert.equal(markers.size, 4)
  const btc = active()
  for (let i = 0; i < 8; i++) {
    q('.study-config .run').click()
    await nextTick()
    await nextTick()
  }
  assert.equal(runs, 9)
  assert.equal(document.querySelectorAll('.tab').length, 1)
  btc.querySelector('.scroll').scrollTop = 41
  await switchTo('2')
  await open()
  assert.equal(ethMarkers.size, 4)
  assert.equal(markers.size, 0)
  const eth = active()
  eth.querySelector('nav button:nth-child(3)').click()
  await nextTick()
  eth.querySelector('input[type=checkbox]').click()
  await nextTick()
  await switchTo('1')
  assert.equal(active(), btc)
  assert.equal(btc.querySelector('.scroll').scrollTop, 41)
  assert.equal(ethMarkers.size, 0)
  await switchTo('2')
  assert.equal(active().querySelector('input[type=checkbox]').checked, false)
  assert.ok(active().querySelector('nav button:nth-child(3)').classList.contains('selected'))
  await click('[title="关闭回测"]')
  await switchTo('1')
  for (let i = 0; i < 8; i++) await open()
  assert.equal(runs, 10)
  await click('[title="固定结果只在本次会话内保留"]')
  assert.match(active().textContent, /只读/)
  await switchTo('2')
  assert.equal(ethMarkers.size, 0)
  await click('.trade:nth-child(1) button')
  assert.equal(window.tabs.state.activeTabId, '1')
  assert.equal(located, times[5])
  assert.equal(markers.size, 2)
  window.cell.value = 1
  await nextTick()
  assert.equal(markers.size, 0)
  await click('.trade:nth-child(2) button')
  assert.equal(window.cell.value, 0)
  assert.equal(located, times[8])
  await click('[title="打开来源图格的活动报告，保留固定结果"]')
  await nextTick()
  assert.equal(document.querySelectorAll('.tab').length, 2)
  assert.equal(markers.size, 4)
  await click('.tab')
  await click('[title="固定结果只在本次会话内保留"]')
  assert.match(active().textContent, /只读/)
  await open()
  assert.equal(runs, 11)
  await click('[title="关闭回测"]')
  await click('[title="关闭回测"]')
  assert.equal(markers.size, 0)
  assert.equal(listeners.size, 0)

  const original = window.api.pythonStudy
  let finish
  window.api.pythonStudy = () => new Promise(resolve => { finish = () => resolve(original()) })
  await open()
  moveMain()
  await nextTick()
  const pending = documents.get(activeDocument.value)
  await switchTo('2')
  finish()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(ethMarkers.size, 0)
  assert.equal(markers.size, 0)
  pending.restore()
  await nextTick()
  assert.equal(window.tabs.state.activeTabId, '1')
  assert.equal(markers.size, 4)
  await click('[title="固定结果只在本次会话内保留"]')
  window.tabs.state.tabs.shift()
  await switchTo('2')
  for (const callback of listeners) callback({ event:'source', path:'breakout.py' })
  await nextTick()
  assert.ok(active().querySelector('.caption'))
  await click('nav button:nth-child(2)')
  await click('.trade button')
  assert.equal(window.tabs.state.activeTabId, '3')
  assert.equal(markers.size, 2)
  await open()
  window.workspace.value = 'new'
  await nextTick()
  finish()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(listeners.size, 0)
  assert.equal(markers.size, 0)
  assert.equal(q('.study'), null)
  const { hydrateDockLayout, exportDockLayout, initialZone, setPreference } = window.prefs
  hydrateDockLayout({ preferences: { study: 'right', editor: 'bottom', logs: 'main' }, height: -20 })
  assert.equal(initialZone('study'), 'bottom')
  assert.equal(initialZone('editor'), 'right')
  assert.equal(initialZone('logs'), 'right')
  assert.equal(exportDockLayout('new').height, undefined)
  setPreference('study', 'main')
  window.api.pythonStudy = original
  const start = runs
  await open()
  assert.equal(runs, start + 1)
  assert.ok(q('#report-main .study'))
  const saved = exportDockLayout('new')
  assert.equal(saved.last.study, undefined)
  assert.deepEqual(saved.mainFiles, [])
  setPreference('study', 'bottom')
  await open()
  assert.equal(runs, start + 1)
  assert.ok(q('#report-main .study'))
  documents.get(activeDocument.value).restore()
  await nextTick()
  setPreference('study', 'last')
  assert.equal(initialZone('study'), 'bottom')
  await click('[title="最大化面板"]')
  assert.equal(exportDockLayout('new').collapsed, false)
  moveMain()
  await nextTick()
  assert.equal(initialZone('study'), 'main')
  documents.get(activeDocument.value).close()
  await nextTick()
  assert.equal(q('.study'), null)
  hydrateDockLayout()
  assert.equal(initialZone('study'), 'bottom')

  // Same chart, independent strategy parameters, invalidation and diagnostics.
  withLines = true
  await open()
  const first = active()
  const lineIds = window.chart.strategyLines()
  assert.equal(lineIds.length, 1)
  const beforeToggle = runs
  const toggleLines = first.querySelector('label[title*="策略线"] input')
  toggleLines.click()
  await nextTick()
  assert.equal(window.chart.strategyLines().length, 0)
  assert.equal(markers.size, 4)
  toggleLines.click()
  await nextTick()
  assert.deepEqual(window.chart.strategyLines(), lineIds)
  assert.equal(runs, beforeToggle)
  const period = q('.study-config input[type=number]')
  period.value = '5'
  period.dispatchEvent(new window.Event('input'))
  q('.study-config .run').click()
  await new Promise(resolve => setImmediate(resolve))
  assert.match(first.textContent, /period=5/)
  assert.equal(window.chart.strategyLines().length, 1)
  assert.notDeepEqual(window.chart.strategyLines(), lineIds)
  await open('plain.py')
  assert.equal(window.chart.strategyLines().length, 0)
  withLines = false
  assert.notEqual(active(), first)
  assert.equal(active().querySelector('input[type=number]'), null)
  assert.match(active().textContent, /预热 0 根/)
  assert.equal(document.querySelectorAll('.tab').length, 2)
  for (const callback of listeners) callback({ event:'source', path:'new/strategies/plain.py' })
  await nextTick()
  assert.match(active().textContent, /源码已更新/)
  const describe = window.api.describeStrategy
  window.api.describeStrategy = async () => { throw Error('on_bar missing') }
  q('.study-config .run').click()
  await new Promise(resolve => setImmediate(resolve))
  assert.match(active().textContent, /plain.py.*on_bar missing/)
  window.api.describeStrategy = describe
  await open()
  assert.equal(active(), first)
  assert.equal(first.querySelector('pre'), null)
  assert.equal(q('.study-config input[type=number]').value, '5')
  assert.equal(markers.size, 4)
  // A cancelled task can finish after a newer result, but cannot replace it.
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const rerun = async () => { q('.study-config .run').click(); await settle() }
  const mode = q('.study-config [aria-label="默认仓位"]')
  const choose = async value => {
    mode.value = value
    mode.dispatchEvent(new window.Event('change'))
    await nextTick()
  }
  await choose('percent')
  assert.match(first.querySelector('.caption').textContent, /默认仓位 全仓/)
  await rerun()
  assert.match(first.querySelector('.caption').textContent, /默认仓位 可用资金 50%/)
  const ratio = q('.study-config [aria-label="资金比例"]')
  ratio.value = '101'
  ratio.dispatchEvent(new window.Event('input'))
  await rerun()
  assert.match(first.textContent, /不超过 100%/)
  assert.match(first.querySelector('.caption').textContent, /默认仓位 可用资金 50%/)
  await choose('amount')
  await rerun()
  assert.match(first.querySelector('.caption').textContent, /默认仓位 含费金额 500/)
  await choose('full')
  await rerun()
  let late, slowId
  window.api.pythonStudy = (body, id) => new Promise(resolve => {
    slowId = id
    late = async () => resolve({ ...await original(body), inputs: { period: 99 } })
  })
  await rerun()
  for (const listener of progress) listener({ id: slowId, phase: 'running', done: 25, total: 100 })
  await nextTick()
  assert.match(first.textContent, /25\/100/)
  q('.study-config .cancel').click()
  await nextTick()
  assert.ok(released.includes(slowId))
  assert.match(first.textContent, /已取消.*显示上次成功报告/)
  assert.match(first.textContent, /period=5/)
  window.api.pythonStudy = original
  await rerun()
  await late()
  await settle()
  assert.match(first.textContent, /已完成/)
  assert.match(first.textContent, /period=5/)
  assert.doesNotMatch(first.textContent, /period=99/)
  assert.equal(progress.size, 0)
  for (const message of ['回测超时', 'on_bar error', 'ModuleNotFoundError: library.rules', '缺少本地行情快照', '已收盘样本不足']) {
    window.api.pythonStudy = async () => { throw Error(message) }
    await rerun()
    assert.match(first.textContent, message === '回测超时' ? /已超时/ : /运行失败/)
    assert.ok(first.textContent.includes(message))
    assert.doesNotMatch(first.textContent, /已完成/)
    assert.match(first.textContent, /显示上次成功报告/)
    assert.match(first.textContent, /period=5/)
    assert.equal(markers.size, 4)
  }
  window.api.pythonStudy = async () => {
    throw Error("Traceback (most recent call last):\n  File 'breakout.py', line 3\nModuleNotFoundError: No module named 'library.rules'\n")
  }
  await rerun()
  assert.match(first.querySelector('pre[role=status]').textContent, /找不到 Python 模块 library.rules/)
  assert.match(first.querySelector('.traceback pre').textContent, /line 3/)
  assert.doesNotMatch(q('.study-config .error').textContent, /Traceback/)
  window.api.describeStrategy = async () => ({ revision: 'test', warmup: 'period',
    fields: { period: { default: 3, kind: 'int' } } })
  window.api.pythonStudy = async body => {
    const data = await original(body)
    data.performance.curve = Array.from({length: 1000}, (_, i) => ({
      time: times[0] + (i+1)*3600000, equity: i === 422 ? '500' : '100', drawdown: '0'
    }))
    data.performance.peakTime = times[7]
    data.performance.troughTime = times[9]
    return { ...data, tradeCount: 51 }
  }
  await rerun()
  assert.match(first.textContent, /已完成/)
  const points = first.querySelector('polyline').getAttribute('points').split(' ')
  assert.ok(points.length < 450)
  assert.ok(points.includes('423,3'))
  assert.match(first.textContent, /统计 1000 根/)
  first.querySelector('.metrics > div:nth-child(3) button').click()
  await nextTick()
  assert.equal(located, times[6])
  let oldPage
  window.api.studyPage = async (_, table, index) => {
    assert.equal(table, 'trades')
    if (!index) return new Promise(resolve => { oldPage = resolve })
    return { trades: trades.slice(1), fills: [] }
  }
  first.querySelector('nav button:nth-child(2)').click()
  await settle()
  ;[...first.querySelectorAll('nav button')].find(b => b.textContent === '下一页').click()
  await settle()
  oldPage({ trades, fills: [] })
  await settle()
  assert.match(first.querySelector('.trade').textContent, /#51/)
  assert.equal(first.querySelectorAll('.trade').length, 1)
  window.api.studyPage = async (_, table, index) => {
    assert.equal(table, 'decisions')
    assert.equal(index, 0)
    const base = { cash: '100', equity: '100', quantity: '0', observations: { 前高: '101' } }
    return { decisions: [
      { ...base, time: times[3], available: times[4], checks: { 突破: false }, side: null,
        status: 'idle', reason: null, fillTime: null, fillPrice: null },
      { ...base, time: times[4], available: times[5], checks: { 突破: true, 放量: true },
        side: 'buy', reason: '放量突破', status: 'filled', fillTime: times[5], fillPrice: '102' },
      { ...base, time: times[6], available: times[7], checks: {}, side: 'buy', reason: '测试',
        sizing: { source: 'strategy', kind: 'quantity', value: '10' },
        status: 'insufficient_cash', rejectTime: times[7], requiredCash: '1011.01',
        fillTime: null, fillPrice: null }
    ] }
  }
  first.querySelector('nav button:nth-child(4)').click()
  await settle()
  const [idle, buy, rejected] = first.querySelectorAll('.decisions tbody tr')
  assert.match(idle.textContent, /不成立.*未评估.*101.*无意图/s)
  assert.match(rejected.textContent, /策略指定 · 数量 10.*资金不足.*1,011.01/s)
  assert.match(buy.textContent, /放量突破.*成交价 102/s)
  assert.equal(crosshair.size, 1)
  const beforeHover = runs
  hover(times[3] / 1000)
  await nextTick()
  assert.ok(idle.classList.contains('focused'))
  buy.querySelector('button').click()
  await settle()
  assert.equal(located, times[4])
  assert.equal(mirrored, times[4])
  hover(times[3])
  await nextTick()
  assert.ok(buy.classList.contains('focused'))
  assert.equal(beforeHover, runs)
  buy.querySelectorAll('button')[1].click()
  await settle()
  assert.equal(located, times[5])

  assert.equal(mirrored, null)
  const filterBy = async (field, value) => {
    const input = first.querySelector('[aria-label="' + field + '筛选"]')
    input.value = value
    input.dispatchEvent(new window.Event('change'))
    await settle()
  }
  const decisionRows = () => first.querySelectorAll('.decisions tbody tr')
  await filterBy('放量', '-')
  assert.equal(decisionRows().length, 2)
  await filterBy('突破', '0')
  assert.equal(decisionRows().length, 1)
  assert.match(decisionRows()[0].textContent, /无意图/)
  await filterBy('放量', '1')
  assert.match(first.textContent, /没有符合条件/)
  await filterBy('突破', '1')
  assert.match(decisionRows()[0].textContent, /放量突破/)
  hover(times[3])
  await nextTick()
  assert.match(first.textContent, /不在筛选结果内/)
  assert.equal(beforeHover, runs)
  first.querySelector('nav button:nth-child(5)').click()
  await settle()
  assert.equal(crosshair.size, 0)
  assert.match(first.querySelector('.run-info').textContent, /strategies.*breakout.py.*period.*UTC\+8.*3.12.*0.3.0/s)
  window.api.studyPage = async (_, table) => {
    if (table === 'fills') return { fills: [{ time: times[5], side: 'buy', signalTime: times[4], reason: '放量突破' }] }
    throw new Error('已缓存的决策页不应重复读取')
  }
  first.querySelector('nav button:nth-child(3)').click()
  await settle()
  first.querySelector('tbody tr td:nth-child(2) button').click()
  await settle()
  assert.equal(mirrored, times[4])
  assert.equal(decisionRows().length, 3)
  assert.match(first.querySelector('tr.focused').textContent, /放量突破/)
  // Sparse filters span physical pages. Hovering changes the displayed page only.
  const many = Array.from({ length: 121 }, (_, i) => ({
    time: times[0] + i * 3600000, states: i % 2 ? '1-' : '0-'
  }))
  window.api.pythonStudy = async body => ({
    ...await original(body), decisionCount: many.length, decisionIndex: many
  })
  const pagesRead = []
  window.api.studyPage = async (_, table, index) => {
    assert.equal(table, 'decisions')
    pagesRead.push(index)
    return { decisions: many.slice(index * 50, index * 50 + 50).map(row => ({
      time: row.time, available: row.time + 3600000, cash: '100', quantity: '0', equity: '100',
      checks: { 突破: row.states[0] === '1' }, observations: {}, side: null, status: 'idle',
      fillTime: null, fillPrice: null
    })) }
  }
  await rerun()
  assert.equal(decisionRows().length, 50)
  await filterBy('突破', '1')
  assert.equal(decisionRows().length, 50)
  const beforePaging = runs
  hover(many[119].time)
  await settle()
  assert.equal(decisionRows().length, 10)
  assert.ok(decisionRows()[9].classList.contains('focused'))
  assert.deepEqual(pagesRead, [0, 1, 2])
  hover(many[1].time)
  await settle()
  assert.ok(decisionRows()[0].classList.contains('focused'))
  assert.equal(runs, beforePaging)
  assert.equal(pagesRead.length, 3)
  // A dock can disappear or move while each chart keeps its own draft and job.
  window.workspace.value = 'config'
  await settle()
  window.api.describeStrategy = describe
  window.chart.getData = () => Array.from({ length: 60 }, (_, i) => ({
    time: times[0] + i * 3600000, open: 100, high: 101, low: 99, close: 100, volume: 10
  }))
  const requests = []
  window.api.pythonStudy = async body => { requests.push(body); return original(body) }
  const selectFile = async name => {
    const field = q('[aria-label="选择策略"]')
    field.value = name
    field.dispatchEvent(new window.Event('change'))
    await settle()
  }
  const parameter = '.study-config fieldset details:first-child input'
  const edit = async (selector, value) => {
    const input = q(selector)
    input.value = String(value)
    input.dispatchEvent(new window.Event('input'))
    await nextTick()
  }
  const savedDescribe = window.api.describeStrategy
  window.api.describeStrategy = async () => ({
    revision: 'test', warmup: 'period', fields: {
      period: { default: 3, kind: 'int' },
      'a.period': { default: 2, kind: 'int', group: 'a', groupLabel: '过滤' },
      'b.period': { default: 9, kind: 'int', group: 'b', groupLabel: '确认' }
    }
  })
  await selectFile('breakout.py')
  window.api.describeStrategy = savedDescribe
  const nested = document.querySelectorAll('.study-config details details')
  assert.deepEqual([...nested].map(el => el.querySelector('summary').textContent), ['过滤','确认'])
  await edit('.study-config details details input', 8)
  await edit(parameter, 20)
  await edit('[aria-label="初始资金"]', 2200)
  await edit('[aria-label="单边费率"]', 0.2)
  await edit('[aria-label="单边滑点"]', 0.3)
  assert.equal(requests.length, 0)
  await rerun()
  assert.deepEqual(requests[0].inputs, {period:20, 'a.period':8, 'b.period':9})
  assert.equal(requests[0].initialCash, 2200)
  assert.equal(requests[0].feeRate, 0.002)
  assert.equal(requests[0].slippage, 0.003)
  active().querySelector('header button').click()
  const dock = window.leftDock
  const [upper, lower] = dock.collectLeaves()
  assert.equal(upper.activeTabId, 'backtest')
  dock.dropTab({ leafId: upper.id, tabId: 'backtest' }, lower.id, 'center')
  const savedDock = dock.exportTree()
  dock.resetForWorkspace()
  dock.hydrateFromDisk(savedDock)
  assert.equal(dock.findLeaf(lower.id).activeTabId, 'backtest')
  await edit(parameter, 30)
  await edit(parameter, 20)
  assert.doesNotMatch(active().textContent, /显示上次成功报告/)
  await edit(parameter, 30)
  assert.match(active().textContent, /显示上次成功报告.*period=20/s)
  window.configVisible.value = false
  await nextTick()
  window.configVisible.value = true
  await nextTick()
  assert.equal(q(parameter).value, '30')
  await switchTo('2')
  await selectFile('breakout.py')
  assert.equal(q(parameter).value, '3')
  assert.equal(q('[aria-label="初始资金"]').value, '1001')
  await edit(parameter, 6)
  await switchTo('3')
  assert.equal(q(parameter).value, '30')
  assert.equal(requests.length, 1)
  await click('[title="固定结果只在本次会话内保留"]')
  const fixed = active()
  await selectFile('breakout.py')
  assert.equal(q(parameter).value, '30')
  let finishBTC
  window.api.pythonStudy = body => new Promise(resolve => {
    finishBTC = async () => resolve(await original(body))
  })
  await rerun()
  await switchTo('2')
  assert.equal(q(parameter).value, '6')
  window.api.pythonStudy = original
  await rerun()
  await finishBTC()
  await settle()
  assert.match(active().textContent, /period=6/)
  await switchTo('3')
  assert.match(active().textContent, /period=30/)
  assert.match(fixed.textContent, /period=20/)
  assert.doesNotMatch(fixed.textContent, /参数已修改/)
  await selectFile('plain.py')
  assert.equal(q(parameter), null)
  await selectFile('breakout.py')
  assert.equal(q(parameter).value, '30')
  await click('.study-config .reset')
  assert.equal(q(parameter).value, '3')
  assert.match(active().textContent, /period=30/)
  for (const callback of listeners) callback({ event: 'source', path: 'old/library/patterns.py' })
  await nextTick()
  assert.doesNotMatch(fixed.textContent, /源码已更新/)
  for (const callback of listeners) callback({ event: 'tree', path: 'config/library' })
  await nextTick()
  assert.match(fixed.textContent, /源码已更新 · 保留原版本/)
  assert.match(active().textContent, /源码已更新/)
  assert.match(active().textContent, /period=30/)
  window.api.describeStrategy = async () => ({
    revision: 'renamed', warmup: 0, fields: { window: { default: 4, kind: 'int' } }
  })
  window.api.pythonStudy = async body => { requests.push(body); return original(body) }
  await rerun()
  await settle()
  assert.match(active().textContent, /未沿用旧参数 period/)
  assert.deepEqual(requests.at(-1).inputs, { window: 4 })
  assert.deepEqual(errors, [])
})

test('editor and logs move between real dock outlets without remounting', async t => {
  const dom = new JSDOM('<div id="app"></div>', { url: 'http://localhost' })
  const { window } = dom
  const { document } = window
  t.after(() => window.close())
  window.HTMLElement.prototype.scrollIntoView = () => {}
  class ResizeObserver { observe() {} disconnect() {} }
  Object.assign(globalThis, { window, document, ResizeObserver, localStorage: window.localStorage,
    requestAnimationFrame: fn => window.setTimeout(fn, 0),
    Document: window.Document, ShadowRoot: window.ShadowRoot, Element: window.Element,
    HTMLElement: window.HTMLElement, SVGElement: window.SVGElement })
  const mocks = {
    'monaco-editor': `export const KeyCode = {}, KeyMod = {}
    export class Range { constructor(...args) { this.args = args } }
    export const Uri = { file: path => path }
    export const editor = {
      MouseTargetType: { CONTENT_TEXT: 6 },
      getModel() {}, setModelLanguage() {},
      createModel(value) {
        const listeners = new Set()
        return {getValue: () => value, getVersionId: () => 1, dispose() {listeners.clear()},
          getWordAtPosition() {return { startColumn: 1, endColumn: 9 }},
          pushStackElement() {}, getFullModelRange() { return {} },
          pushEditOperations(_, edits) { this.setValue(edits[0].text) },
          setValue(text) { value = text; listeners.forEach(fn => fn()) },
          onDidChangeContent(fn) { listeners.add(fn); return { dispose: () => listeners.delete(fn) } }
        }
      },
      create(host) {
        window.created++
        let model
        return window.editor = {
          host, updateOptions() {}, addAction() {return {dispose(){}}},
          getModel() {return model}, hasTextFocus() {return true},
          getScrollTop() {return 43}, setScrollTop(x) {this.scroll = x},
          getLayoutInfo() {return {contentWidth: 400}}, revealLineInCenter() {},
          changeViewZones(fn) {fn({addZone: z => {
            this.peek = z.domNode
            this.suppressMouseDown = z.suppressMouseDown
            return 'zone'
          }, removeZone: () => {this.peek = null}})},
          createDecorationsCollection() { return {clear: () => this.links = [], set: links => this.links = links} },
          onMouseMove(fn) {this.move = fn; return {dispose(){}}}, onMouseLeave() {return {dispose(){}}},
          onMouseDown(fn) {this.down = fn; return {dispose(){}}}, onKeyDown() {return {dispose(){}}},
          onDidChangeModel() {return {dispose(){}}}, setModel(next) {model = next}, layout() {}, focus() {},
          saveViewState() { return {cursor: 12} }, restoreViewState(state) { this.restored = state.cursor },
          dispose() { window.disposed++ },
          onDidChangeModelContent() {return {dispose(){}}},
          onDidFocusEditorText() {return {dispose(){}}}, onDidBlurEditorWidget() {return {dispose(){}}},
          setValue(text) { model.setValue(text) }, get value() { return model.getValue() }
        }
      }
    }`,
    workspace: `import {ref} from 'vue'; export const workspaceStore = {
      state: {current:'demo'}, navigate(t) {window.destination = t}, go(dir) {window.direction = dir}, syncActiveEditor() {}, forgetEditorTab() {}, workspacePath: ref('demo')
    }`,
    layout: 'export const layoutStore = { state: {logs: []}, ensureRightOpen() {}, appendLog() {} }',
    markdown: 'export const renderMarkdown = text => text',
    orchestrator: 'export function schedulePythonRecalculate() {}; export function recalculateActivePythonIndicator() {}',
    useWindowChrome: 'export const useWindowChrome = () => ({chrome: { usesNativeControls: true }})',
    tabs: `import {ref} from 'vue'; export const tabsStore = {
      state: {tabs:[], activeTabId:null}, activeTab: ref(), chartTabs: ref([])
    }`
  }
  const result = await build({
    configFile: false, logLevel: 'error', publicDir: false,
    plugins: [vue(), {
      name: 'surface-test', enforce: 'pre',
      resolveId(id) {
        if (id === '@shared/ipc') return resolve('src/shared/ipc.ts')
        if (id === 'surface-test' || id.endsWith('/surface-test') || id.endsWith('\\surface-test')) return '\0surface-test'
        const name = id.split('/').pop()
        if (Object.hasOwn(mocks, name)) return '\0' + name
        if (/^(AgentPanel|PanelToggle|WorkspaceTree|WindowControls|StudyPanel)\.vue$/.test(name)) return '\0empty'
      },
      load(id) {
        if (id === '\0empty') return 'export default {render: () => null}'
        if (id === '\0surface-test') return `
          import {createApp, h, nextTick} from 'vue'
          import Surfaces from '/src/renderer/src/components/dock/DockSurfaces.vue'
          import Bottom from '/src/renderer/src/components/dock/BottomDock.vue'
          import Leaf from '/src/renderer/src/components/dock/DockLeaf.vue'
          import Tabs from '/src/renderer/src/components/TabBar.vue'
          import DropTarget from '/src/renderer/src/components/dock/DropTarget.vue'
          import {ideDockStore as store} from '/src/renderer/src/stores/ideDock'
          import * as prefs from '/src/renderer/src/stores/dockLayout'
          import * as placement from '/src/renderer/src/components/dock/placement'
          import * as persist from '/src/renderer/src/utils/workspaceUiPersist'
          import * as docs from '/src/renderer/src/stores/editorDocuments'
          import * as navigation from '/src/renderer/src/stores/editorNavigation'
          import {mouseHistory} from '/src/renderer/src/python/navigation'
          import {languageStatus} from '/src/renderer/src/stores/language'
          import {byFile, selectedProblem} from '/src/renderer/src/stores/problems'
          Object.assign(window, {byFile, selectedProblem})
          window.addEventListener('mousedown', mouseHistory, true)
          window.languageStatus = languageStatus
          import * as search from '/src/renderer/src/utils/editorSearch'
          window.search = search
          window.navigation = navigation
          window.docs = docs
          const {rewriteIdeDockPaths} = persist
          window.persist = persist
          Object.assign(window, {prefs, placement, rewriteIdeDockPaths})
          store.openFileTab('patterns.py')
          function leaves(node) {
            if (!node) return []
            if (node.type === 'leaf') return h(Leaf, {key: node.id, leaf: node})
            return node.children.flatMap(leaves)
          }
          export const app = createApp({render: () => [
            h(Tabs), h(Bottom), leaves(store.rightTree()), h(Surfaces),
            ...['main','bottom','right'].map(zone => h(DropTarget, {zone}))
          ]})
          export {nextTick, store}
        `
        if (id.startsWith('\0')) return mocks[id.slice(1)]
      }
    }],
    build: { write: false, minify: false, lib: { entry: 'surface-test', formats: ['es'] } }
  })
  const chunk = [result].flat()[0].output.find(item => item.isEntry)
  const { app, nextTick, store } = await import('data:text/javascript;base64,' + Buffer.from(chunk.code).toString('base64'))
  const errors = []
  app.config.errorHandler = err => errors.push(String(err))
  const writes = []
  window.created = window.disposed = 0
  window.api = {
    readTextFile: async () => 'original',
    confirmEditor: () => 'cancel',
    saveEditorFile: (...args) => { writes.push(args); return null },
    writeTextFile: async (...args) => writes.push(args)
  }
  window.confirm = () => false
  const q = selector => document.querySelector(selector)
  const settle = async () => { await nextTick(); await new Promise(resolve => setImmediate(resolve)); assert.deepEqual(errors, []) }
  const dragTab = async (selector, zone) => {
    const drag = new window.Event('dragstart', { bubbles: true })
    drag.dataTransfer = { setData() {} }
    q(selector).closest('.tab').dispatchEvent(drag)
    await settle()
    assert.equal(document.querySelectorAll('.dock-target').length, 1)
    const over = new window.Event('dragover', { bubbles: true, cancelable: true })
    over.dataTransfer = drag.dataTransfer
    q('.dock-target.' + zone).dispatchEvent(over)
    assert.ok(over.defaultPrevented)
    assert.equal(over.dataTransfer.dropEffect, 'move')
    q('.dock-target.' + zone).dispatchEvent(new window.Event('drop', { bubbles: true }))
    await settle()
    assert.equal(q('.dock-target'), null)
  }
  const move = async selector => {
    assert.ok(q(selector), selector)
    q(selector).dispatchEvent(new window.Event('change'))
    await settle()
  }
  app.mount('#app')
  t.after(() => app.unmount())
  await settle()
  const editor = window.editor
  assert.equal(editor.value, 'original')
  editor.setValue('unsaved')
  window.languageStatus.value = { state: 'ready' }
  window.api.language = async () => ({ targets: [{path: 'patterns.py', line: 1, column: 1}] })
  const pointer = { event: {leftButton: true, ctrlKey: true, metaKey: true, preventDefault() {}},
    target: {type: 6, position: {lineNumber: 1, column: 3}} }
  editor.move(pointer)
  await settle()
  assert.equal(editor.links[0].options.inlineClassName, 'python-definition-link')
  pointer.event.altKey = true
  editor.down(pointer)
  await settle()
  assert.match(editor.peek.textContent, /unsaved/)
  const side = button => window.dispatchEvent(new window.MouseEvent('mousedown', {button}))
  side(3)
  assert.equal(editor.peek, null)
  assert.equal(editor.scroll, 43)
  assert.equal(window.direction, undefined)
  editor.down(pointer)
  await settle()
  assert.ok(!editor.suppressMouseDown, 'Monaco must not capture preview button clicks')
  editor.peek.querySelector('button:last-of-type').click()
  assert.equal(editor.peek, null)
  assert.equal(window.destination.path, 'patterns.py')
  window.destination = undefined
  pointer.event.altKey = false
  editor.down(pointer)
  await settle()
  assert.equal(window.destination.path, 'patterns.py')
  side(3)
  assert.equal(window.direction, 'back')
  side(4)
  assert.equal(window.direction, 'forward')
  window.languageStatus.value = undefined
  const fileTab = '.leaf-tabs .tab[title="patterns.py"]'
  assert.equal(q(fileTab + ' .move-menu'), null)
  await dragTab(fileTab, 'main')
  assert.equal(q('.main-surface .monaco-host'), editor.host)
  q('.extra .close').click()
  await settle()
  assert.equal(q('.main-surface .monaco-host'), editor.host)
  assert.equal(q('.extra .move-menu'), null)
  await dragTab('.extra', 'right')
  assert.equal(q('.leaf-body .monaco-host'), editor.host)
  assert.equal(editor.value, 'unsaved')
  assert.equal(editor.restored, 12)
  assert.equal(window.created, 1)
  assert.equal(window.disposed, 0)
  const logs = q('.logs-root')
  assert.ok(logs)
  const filter = q('.search-input')
  filter.value = 'python'
  filter.dispatchEvent(new window.Event('input'))
  await dragTab('.leaf-tabs [title="移至底部"]', 'bottom')
  assert.equal(q('#study-body .logs-root'), logs)
  assert.equal(q('.search-input').value, 'python')
  store.openBuiltin('logs')
  await settle()
  assert.equal(document.querySelectorAll('.logs-root').length, 1)
  await move('.bar [title="移至右栏"]')
  assert.equal(q('.leaf-body .logs-root'), logs)
  await new Promise(resolve => window.setTimeout(resolve, 550))
  assert.deepEqual(writes, [])
  assert.ok(q(fileTab + ' .dirty'))
  window.docs.saveAll()
  await settle()
  assert.equal(q(fileTab + ' .dirty'), null)
  assert.deepEqual(writes, [['patterns.py', 'unsaved', 'original']])
  assert.equal(window.created, 1)
  assert.equal(window.disposed, 0)

  const { prefs, placement, rewriteIdeDockPaths } = window
  prefs.setPreference('editor', 'main')
  await settle()
  assert.ok(q('.leaf-body .monaco-host'))
  store.openFileTab('demo/second.py')
  await settle()
  assert.equal(placement.activeDocument.value, 'file:demo/second.py')
  const moved = window.editor
  moved.setValue('draft to move')
  const oldProblem = { path: 'demo/second.py', severity: 1 }
  window.byFile.set(oldProblem.path, [oldProblem])
  window.selectedProblem.value = oldProblem
  placement.movedFiles.set('file:demo/new.py', 'file:demo/second.py')
  store.moveEditor('demo/second.py', 'demo/new.py')
  await settle()
  assert.equal(placement.activeDocument.value, 'file:demo/new.py')
  assert.equal(window.docs.modified('demo/new.py'), true)
  assert.equal(window.docs.modified('demo/second.py'), false)
  assert.equal(window.editor, moved)
  assert.equal(moved.value, 'draft to move')
  assert.equal(window.byFile.has(oldProblem.path), false, 'moving a draft clears its old diagnostics')
  assert.equal(window.selectedProblem.value, undefined)
  placement.movedFiles.set('file:demo/second.py', 'file:demo/new.py')
  store.moveEditor('demo/new.py', 'demo/second.py')
  await settle()
  moved.setValue('original')
  prefs.setPreference('editor', 'right')
  prefs.setPreference('logs', 'bottom')
  store.closeTab(store.collectLeaves().find(l => l.tabs.some(tab => tab.id === 'logs')).id, 'logs')
  await settle()
  store.openBuiltin('logs')
  await settle()
  assert.ok(q('#study-body .logs-root'))
  q('[title="折叠底部面板"]').click()
  await settle()
  const snapshot = JSON.parse(JSON.stringify(prefs.exportDockLayout('demo')))
  assert.deepEqual(snapshot.mainFiles, ['second.py'])
  assert.equal(snapshot.activeFile, 'second.py')
  assert.equal(snapshot.logs, 'bottom')
  assert.equal(snapshot.collapsed, true)
  const { persist } = window
  let local
  window.api.saveLayoutOnExit = (root, json) => {
    assert.equal(root, 'demo')
    local = JSON.parse(json)
    return true
  }
  persist.configureWorkspaceUiPersist('demo', () => ({
    version: 1, dock: prefs.exportDockLayout('demo')
  }))
  prefs.setPreference('study', 'last')
  persist.savePendingLayoutOnExit()
  assert.equal(local.dock.preferences.study, 'last')
  assert.equal(local.dock.collapsed, true)
  assert.equal(JSON.stringify(local).includes('unsaved'), false)
  persist.clearWorkspaceUiPersist()
  const raw = rewriteIdeDockPaths(store.exportTree(), 'demo', 'toRel')
  const restored = rewriteIdeDockPaths(raw, 'demo', 'toAbs')
  window.api.existingFiles = async paths => paths.filter(p => p === 'demo/second.py')
  const checked = await store.checkedTree(restored)
  placement.resetPlacement()
  store.hydrateFromDisk(checked)
  prefs.hydrateDockLayout({ ...snapshot, mainFiles: ['missing.py', ...snapshot.mainFiles] })
  await settle()
  assert.deepEqual(store.listOpenEditorPaths(), ['demo/second.py'])
  assert.equal(placement.documents.size, 1)
  assert.equal(placement.activeDocument.value, 'file:demo/second.py')
  assert.ok(q('.main-surface .monaco-host'))
  assert.ok(q('#study-body .logs-root'))
  assert.equal(q('#study-body').style.display, 'none')
  q('[title="展开底部面板"]').click()
  await settle()
  assert.equal(q('#study-body').style.display, '')
  assert.equal(q('.study'), null)
  const nav = window.navigation
  const openPreview = async (path, main) => {
    nav.openLocation({ path, main }, null)
    await settle()
  }
  await openPreview('demo/a.py', true)
  assert.ok(q('.main-surface .monaco-host'))
  await openPreview('demo/b.py', false)
  nav.recordDeparture('demo/b.py')
  await openPreview('demo/c.py', false)
  assert.equal(store.listOpenEditorPaths().includes('demo/b.py'), false)
  assert.equal(placement.documents.has('file:demo/a.py'), true)
  const restoredLocation = nav.travel('demo/c.py', 'back')
  assert.equal(restoredLocation.path, 'demo/b.py')
  assert.equal(restoredLocation.view.cursor, 12)
  nav.openLocation(restoredLocation, 'demo/c.py')
  await settle()
  assert.equal(window.editor.restored, 12)
  window.editor.setValue('new unsaved text')
  assert.equal(window.docs.previewTabs.has('file:demo/b.py'), false)
  await openPreview('demo/d.py', false)
  assert.equal(window.docs.openText('demo/b.py'), 'new unsaved text')
  assert.equal(window.docs.previewTabs.size, 2)
  await openPreview('demo/e.py', true)
  assert.equal(placement.documents.has('file:demo/a.py'), false)
  assert.equal(placement.documents.has('file:demo/e.py'), true)
  nav.relocateHistory(p => p === 'demo/c.py', 'demo/c.py', 'demo/moved.py')
  assert.equal(nav.travel('demo/b.py', 'forward').path, 'demo/moved.py')
  const entries = store.listOpenEditorPaths().map(path => ({path, name: path}))
  const matches = await window.search.searchText(entries, 'unsaved text', window.api.readTextFile,
    window.docs.openText, () => false)
  assert.deepEqual(matches.hits.map(h => [h.path, h.line, h.column, h.length]), [['demo/b.py', 1, 5, 12]])
  const quick = window.search.quickFiles(entries, 'e.py')[0]
  assert.equal(quick.path, 'demo/e.py')
  nav.recordDeparture('demo/d.py')
  nav.recordDeparture(matches.hits[0].path)
  const previous = nav.travel(quick.path, 'back')
  assert.equal(previous.path, 'demo/b.py')
  assert.equal(previous.main, false)
  assert.equal(nav.travel(previous.path, 'back').path, 'demo/d.py')
  assert.equal(nav.travel('demo/d.py', 'forward').path, previous.path)
  assert.equal(nav.travel(previous.path, 'forward').main, true)
  nav.travel(quick.path, 'back')
  nav.recordDeparture(previous.path)
  assert.equal(nav.travel('demo/d.py', 'forward'), undefined)

  // A central file and bottom logs should move together without remounting.
  const mainHost = q('.main-surface .monaco-host')
  const logHost = q('#study-body .logs-root')
  assert.ok(mainHost && logHost)
  const normal = store.exportTree()
  placement.changingLayout.value = true
  window.docs.previewTabs.clear()
  store.switchLayout('demo/e.py')
  await settle()
  assert.equal(q('.leaf-body .monaco-host'), mainHost)
  assert.equal(q('.leaf-body .logs-root'), logHost)
  assert.equal(document.querySelectorAll('.logs-root').length, 1)
  assert.equal(store.state.tree.children[0].activeTabId, 'files')
  store.setSplitSizes(store.state.tree.id, [22, 55, 23])
  const saved = store.exportLayouts()
  assert.deepEqual(saved.normal, normal)
  assert.equal(JSON.stringify(saved).includes('unsaved'), false)
  store.openFileTab('demo/added.py')
  await settle()
  store.switchLayout('demo/e.py')
  await settle()
  assert.ok(store.listOpenEditorPaths().includes('demo/added.py'))
  assert.equal(q('.main-surface .monaco-host'), mainHost)
  assert.equal(q('#study-body .logs-root'), logHost)
  assert.equal(window.docs.openText('demo/b.py'), 'new unsaved text')
  const beforeReset = store.exportTree()
  store.switchLayout('demo/e.py')
  await settle()
  assert.deepEqual(store.state.tree.sizes.map(Math.round), [22, 55, 23])
  store.resetLayout('demo/e.py')
  await settle()
  assert.notDeepEqual(store.state.tree.sizes.map(Math.round), [22, 55, 23])
  assert.deepEqual(store.exportLayouts().normal, beforeReset)
  store.switchLayout('demo/e.py')
  await settle()
  placement.changingLayout.value = false
  nav.resetNavigation()
  assert.equal(nav.history.back.value.length, 0)
  placement.resetPlacement()
  prefs.hydrateDockLayout()
  await settle()
  assert.equal(placement.documents.size, 0)
  assert.equal(placement.bottomLogs.value, undefined)
  assert.equal(prefs.dockLayout.collapsed, false)
  store.openFileTab('middle-click.py')
  await settle()
  const middle = q('.leaf-tabs .tab[title="middle-click.py"]')
  window.editor.setValue('local draft')
  window.api.saveEditorFile = () => ({ cancelled: true })
  assert.equal(window.docs.saveFile('middle-click.py'), false)
  assert.equal(window.docs.openText('middle-click.py'), 'local draft')
  assert.ok(window.docs.modified('middle-click.py'))
  window.api.saveEditorFile = () => ({ external: 'external change' })
  assert.equal(window.docs.saveFile('middle-click.py'), true)
  assert.equal(window.docs.openText('middle-click.py'), 'external change')
  assert.ok(!window.docs.modified('middle-click.py'))
  window.editor.setValue('next draft')
  window.api.saveEditorFile = (...args) => { writes.push(args); return null }
  assert.ok(window.docs.saveFile('middle-click.py'))
  assert.deepEqual(writes.at(-1), ['middle-click.py', 'next draft', 'external change'])
  middle.dispatchEvent(new window.MouseEvent('auxclick', { button: 1, bubbles: true }))
  await settle()
  assert.ok(!store.listOpenEditorPaths().includes('middle-click.py'))
})

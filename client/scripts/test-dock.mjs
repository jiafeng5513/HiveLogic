import assert from 'node:assert/strict'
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
    workspace: "import { ref } from 'vue'; export const workspaceStore = { workspacePath: window.workspace = ref('demo') }",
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
        if (id === 'dock-test' || id.endsWith('/dock-test')) return '\0dock-test'
        const name = id.split('/').pop()
        if (Object.hasOwn(mocks, name)) return '\0' + name
      },
      load(id) {
        if (id === '\0dock-test') return `
          import { createApp, nextTick } from 'vue'
          import Dock from '/src/renderer/src/components/dock/BottomDock.vue'
          import { studyRequest } from '/src/renderer/src/stores/study.ts'
          import * as placement from '/src/renderer/src/components/dock/placement'
          import * as prefs from '/src/renderer/src/stores/dockLayout'
          window.prefs = prefs
          window.placement = placement
          export { nextTick, studyRequest }
          export const app = createApp(Dock)
        `
        if (id.startsWith('\0')) return mocks[id.slice(1)]
      }
    }],
    build: { write: false, minify: false, lib: { entry: 'dock-test', formats: ['es'] } }
  })
  const chunk = [result].flat()[0].output.find(item => item.isEntry)
  const { app, nextTick, studyRequest } = await import('data:text/javascript;base64,' + Buffer.from(chunk.code).toString('base64'))
  const times = Array.from({ length: 10 }, (_, i) => Date.UTC(2025, 0, 1, i))
  const markers = new Map()
  let located, runs = 0, serial = 0
  window.chart = {
    getData: () => times.map(time => ({ time })),
    getSymbol: () => 'BTC-USDT',
    getEffectiveTimeZone: () => 480,
    addSignalMarker(marker) { markers.set(++serial, marker); return serial },
    removeSignalMarker(id) { markers.delete(id) },
    goToTime(time) { located = time }
  }
  const ethMarkers = new Set()
  window.eth = { ...window.chart, getSymbol: () => 'ETH-USDT',
    addSignalMarker() { ethMarkers.add(++serial); return serial },
    removeSignalMarker(id) { ethMarkers.delete(id) }
  }
  const trades = [4, 7].map(i => ({
    entryTime: times[i], exitTime: times[i + 1], entry: '100', exit: '102',
    bars: 1, fees: '0', pnl: '2', returnRate: '0.02'
  }))
  const listeners = new Set()
  window.api = {
    onIndicatorFileChanged(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    async pythonStudy() {
      runs++
      return {
        revision: 'test', equity: '104', events: [], outcomes: { up: 0, flat: 0, down: 0, incomplete: 0 },
        performance: { trades, initial: '100', openTime: null, peakTime: null, troughTime: null,
          net: '4', realized: '4', unrealized: '0', returnRate: '0.04', benchmark: '0.02',
          maxDrawdown: '0', drawdownAmount: '0', avgBars: '1', avgWin: '2', avgLoss: null,
          fees: '0', slipCost: '0', feeRate: '0', slippage: '0', profitFactor: null, payoff: null,
          wins: 2, losses: 0, flat: 0, winRate: '1',
          curve: [{ time: times[9], equity: '104', drawdown: '0' }] },
        fills: trades.flatMap(t => [
          { time: t.entryTime, side: 'buy', price: t.entry },
          { time: t.exitTime, side: 'sell', price: t.exit }
        ])
      }
    }
  }
  const q = selector => document.querySelector(selector)
  const click = async selector => { q(selector).click(); await nextTick() }
  const errors = []
  app.config.errorHandler = err => errors.push(String(err))
  app.mount('#app')
  t.after(() => app.unmount())
  studyRequest.value++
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
  assert.equal(located, times[7])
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
  assert.equal(located, times[4])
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
  const open = async () => { studyRequest.value++; await nextTick(); await nextTick() }
  const active = () => [...document.querySelectorAll('.study')].find(el => el.style.display !== 'none')
  await switchTo('2')
  assert.equal(markers.size, 0)
  assert.equal(active(), undefined)
  await switchTo('1')
  assert.ok(active().querySelector('.trade'))
  assert.equal(markers.size, 4)
  const btc = active()
  for (let i = 0; i < 8; i++) {
    btc.querySelector('header button').click()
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
  eth.querySelector('nav button:nth-child(4)').click()
  await nextTick()
  const filter = eth.querySelector('nav select')
  filter.value = 'negative'
  filter.dispatchEvent(new window.Event('change'))
  await switchTo('1')
  assert.equal(active(), btc)
  assert.equal(btc.querySelector('.scroll').scrollTop, 41)
  assert.equal(ethMarkers.size, 0)
  await switchTo('2')
  assert.equal(active().querySelector('nav select').value, 'negative')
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
  assert.equal(located, times[4])
  assert.equal(markers.size, 2)
  window.cell.value = 1
  await nextTick()
  assert.equal(markers.size, 0)
  await click('.trade:nth-child(2) button')
  assert.equal(window.cell.value, 0)
  assert.equal(located, times[7])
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
    'monaco-editor': `export const editor = {
      setModelLanguage() {},
      create(host) {
        window.created++
        let changed
        return window.editor = {
          host, getModel: () => ({}), layout() {}, focus() {},
          saveViewState() { return {cursor: 12} }, restoreViewState(state) { this.restored = state.cursor },
          dispose() { window.disposed++ },
          onDidChangeModelContent(fn) { changed = fn },
          setValue(text) { this.value = text; changed() }, getValue() { return this.value }
        }
      }
    }`,
    workspace: `import {ref} from 'vue'; export const workspaceStore = {
      state: {}, syncActiveEditor() {}, forgetEditorTab() {}, workspacePath: ref('demo')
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
        if (id === 'surface-test' || id.endsWith('/surface-test')) return '\0surface-test'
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
  assert.deepEqual(writes, [['patterns.py', 'unsaved']])
  assert.equal(window.created, 1)
  assert.equal(window.disposed, 0)

  const { prefs, placement, rewriteIdeDockPaths } = window
  prefs.setPreference('editor', 'main')
  await settle()
  assert.ok(q('.leaf-body .monaco-host'))
  store.openFileTab('demo/second.py')
  await settle()
  assert.equal(placement.activeDocument.value, 'file:demo/second.py')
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
  placement.resetPlacement()
  prefs.hydrateDockLayout()
  await settle()
  assert.equal(placement.documents.size, 0)
  assert.equal(placement.bottomLogs.value, undefined)
  assert.equal(prefs.dockLayout.collapsed, false)
})

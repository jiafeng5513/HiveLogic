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
  Object.assign(globalThis, { window, document, ResizeObserver, Element: window.Element, SVGElement: window.SVGElement })
  t.after(() => window.close())

  const mocks = {
    tabs: `export const tabsStore = {
      state: { activeTabId: '1' }, activeTab: { value: { kind: 'chart', id: '1',
      exchange: 'okx', product: 'spot', timeframe: '1h' } }
    }`,
    workspace: "import { ref } from 'vue'; export const workspaceStore = { workspacePath: ref('demo') }",
    chartHosts: 'export const chartHosts = { get: () => ({ getActiveChart: () => window.chart }) }'
  }
  const result = await build({
    configFile: false, logLevel: 'error', publicDir: false,
    plugins: [vue(), {
      name: 'dock-fixtures', enforce: 'pre',
      resolveId(id) {
        if (id === 'dock-test' || id.endsWith('/dock-test')) return '\0dock-test'
        const name = id.split('/stores/')[1]
        if (Object.hasOwn(mocks, name)) return '\0' + name
      },
      load(id) {
        if (id === '\0dock-test') return `
          import { createApp, nextTick } from 'vue'
          import Dock from '/src/renderer/src/components/dock/BottomDock.vue'
          import { studyRequest } from '/src/renderer/src/stores/study.ts'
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
  const trades = [4, 7].map(i => ({
    entryTime: times[i], exitTime: times[i + 1], entry: '100', exit: '102',
    bars: 1, fees: '0', pnl: '2', returnRate: '0.02'
  }))
  window.api = {
    onIndicatorFileChanged: () => () => {},
    async pythonStudy() {
      runs++
      return {
        revision: 'test', equity: '104', events: [],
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
  await click('[title="最大化面板"]')
  assert.ok(q('.maximized'))
  await click('.trade:nth-child(2) button')
  assert.equal(q('.maximized'), null)
  assert.equal(located, times[7])
  assert.deepEqual([...markers.values()].map(m => m.label), ['#2 买', '#2 卖'])
  await click('[title="折叠底部面板"]')
  assert.equal(q('#study-body').style.display, 'none')
  await click('[title="展开底部面板"]')
  assert.ok(q('.trade.focused'))
  assert.equal(runs, 1)
  await click('.focus-label + button')
  assert.equal(markers.size, 4)
  await click('[title="关闭回测"]')
  assert.equal(markers.size, 0)
  assert.deepEqual(errors, [])
})

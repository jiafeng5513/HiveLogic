import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'vite'

test('a quiet close recalculates once and inputs stay with their own indicator', async t => {
  const mocks = {
    scriptSettings: 'export function readScript() {} export function rememberScript() {}',
    layout: 'export const layoutStore = {appendLog(...args) {window.logs.push(args)}, revealInEditor() {window.jumps++}, setBottomTab() {}}',
    chartHosts: 'export const chartHosts = {get: () => ({getActiveChart: () => window.chart})}',
    tabs: `export const tabsStore = {state: {activeTabId: 'tab'},
      activeTab: {value: {kind:'chart', exchange:'okx', product:'spot', timeframe:'1h'}}}`,
    workspace: `export const workspaceStore = {state: {enabledIndicatorPaths: ['other.py','custom.py'],
      pythonStatus: 'running'}, workspacePath: {value:'demo'}}`
  }
  const bundle = await build({
    configFile: false, logLevel: 'error', publicDir: false,
    plugins: [{
      name: 'confirmation-test', enforce: 'pre',
      resolveId(id) {
        if (id.startsWith('../stores/')) return '\0' + id.split('/').pop()
        if (id === './legendLabel') return '\0legend'
      },
      load(id) {
        if (id === '\0legend') return 'export function patchPythonLegendLabels() {}'
        if (id.startsWith('\0')) return mocks[id.slice(1)]
      }
    }],
    build: { write: false, minify: false, lib: {
      entry: 'src/renderer/src/python/orchestrator.ts', formats: ['es']
    }}
  })
  const entry = [bundle].flat()[0].output.find(chunk => chunk.isEntry)
  const close = 1740787200000 + 3600000
  const row = {time:close-3600000, open:100, high:102, low:99, close:101, volume:10}
  const instances = new Map()
  const calls = []
  let timer
  const original = Date.now
  t.after(() => { Date.now = original; delete globalThis.window })
  Date.now = () => close - 1
  globalThis.window = {
    logs: [], jumps: 0,
    setTimeout(fn, ms) { assert.equal(ms, 1); timer = fn; return 1 },
    chart: {
      getData: () => [row], getSymbol: () => 'BTC-USDT',
      getIndicatorSetup: () => [...instances.keys()].map(id => ({id, instanceId:id})),
      getIndicatorConfig: id => instances.get(id),
      registerIndicator() {}, replaceIndicator() {},
      addIndicator(id, params) { instances.set(id, {id, params}); return id },
      updateIndicator(id, params) { instances.set(id, {id, params}) }
    },
    api: {
      pythonGetStats: async () => ({calculateCount: calls.length}),
      pythonReadMeta: async ({scriptPath, inputs}) => ({
        meta:{confirmedBars: scriptPath === 'custom.py'}, inputs, lookback:1
      }),
      pythonCalculate: async ({scriptPath, inputs, context}) => {
        calls.push([scriptPath, inputs, context.asOfMs])
        const id = scriptPath.split('.')[0]
        const key = id === 'other' ? 'fast' : 'period'
        return {
          meta: { id, plots:[{key:'value',kind:'line'}], inputs:{[key]:{kind:'int',default:3}} },
          series:{value:[101]}, calculateCount:calls.length
        }
      }
    }
  }
  const { recalculateActivePythonIndicator: run, activeIndicatorErrors } = await import(
    'data:text/javascript;base64,' + Buffer.from(entry.code).toString('base64'))
  await run('data-update')
  assert.deepEqual(calls, [['other.py', {}, close-1], ['custom.py', {}, close-1]])
  assert.equal(typeof timer, 'function')
  // The first gear read after registration includes defaults.
  await run('data-update')
  const before = calls.length
  await run('data-update')
  assert.equal(calls.length, before)
  Date.now = () => close
  timer()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls.slice(before), [['custom.py', {period:3}, close]])
  await run('data-update')
  assert.equal(calls.length, before+1)

  // Editing Shape.LABEL_UP may produce both parser and calculation failures.
  const { api } = window
  const { pythonReadMeta, pythonCalculate } = api
  const diagnostics = { file: 'custom.py', line: 12, message: 'incomplete' }
  instances.get('custom').params.period = 20
  api.pythonReadMeta = req => req.scriptPath === 'custom.py'
    ? { meta: {}, diagnostics } : pythonReadMeta(req)
  await run('editor-save')
  assert.match(activeIndicatorErrors()[0], /保留上次成功图层/)
  api.pythonReadMeta = pythonReadMeta
  api.pythonCalculate = req => req.scriptPath === 'custom.py'
    ? { diagnostics: { ...diagnostics, message: 'calculation failed' } } : pythonCalculate(req)
  await run('fs-watch')
  assert.equal(window.jumps, 0)
  assert.equal(window.logs.filter(([, loc]) => loc?.file === 'custom.py' && loc.line === 12).length, 2)
  assert.equal(instances.get('custom').params.period, 20)
  api.pythonCalculate = pythonCalculate
  await run('editor-save')
  assert.deepEqual(activeIndicatorErrors(), [])
  assert.deepEqual(calls.at(-1), ['custom.py', {period:20}, close])
  assert.equal(instances.get('custom').params.period, 20)
})

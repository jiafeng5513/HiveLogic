import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'

test('parameter drafts survive polling and logs until committed or cancelled', async t => {
  const { window } = new JSDOM('<div id="app"></div>')
  const { document } = window
  Object.assign(globalThis, { window, document, Element: window.Element, SVGElement: window.SVGElement })
  t.after(() => window.close())
  let poll
  window.setInterval = fn => { poll = fn; return 1 }
  const writes = []
  let params = { period: 3, title: 'old' }
  window.chart = {
    indicatorEngine: { getActiveIndicators: () => [{ id: 'breakout', instanceId: 'one' }] },
    getIndicatorConfig: () => ({ params }),
    updateIndicator(id, next) { params = next; writes.push(next) }
  }
  const fixtures = {
    workspace: 'export const workspaceStore = { state: { activeIndicatorPath: null } }',
    tabs: "export const tabsStore = { state: { activeTabId: '1' } }",
    chartHosts: 'export const chartHosts = { get: () => ({ getActiveChart: () => window.chart }) }',
    layout: `import { reactive } from 'vue'
      export const layoutStore = { state: reactive({ logs: [] }), appendLog(s) { this.state.logs.push(s) } }
      window.log = () => layoutStore.appendLog('tick')`,
    orchestrator: `export function schedulePythonRecalculate() {}
      export const indicatorScriptId = path => path
      export const getLivePythonPlugins = () => new Map([['breakout', { descriptor: {
        inputs: {period: {kind:'int', min:1, max:100}, title: {kind:'text'}}
      }}]])`
  }
  const bundle = await build({
    configFile: false, publicDir: false, logLevel: 'error',
    plugins: [vue(), {
      name: 'params-test', enforce: 'pre',
      resolveId(id) {
        const name = id.split(/[\\/]/).pop()
        if (name === 'params-test' || Object.hasOwn(fixtures, name)) return '\0' + name
      },
      load(id) {
        if (id === '\0params-test') return `
          import { createApp, nextTick } from 'vue'
          import Panel from '/src/renderer/src/components/ParamsPanel.vue'
          export const app = createApp(Panel)
          export { nextTick }`
        if (id.startsWith('\0')) return fixtures[id.slice(1)]
      }
    }],
    build: { write: false, minify: false, lib: { entry: 'params-test', formats: ['es'] } }
  })
  const entry = [bundle].flat()[0].output.find(item => item.isEntry)
  const { app, nextTick } = await import('data:text/javascript;base64,' + Buffer.from(entry.code).toString('base64'))
  app.mount('#app')
  t.after(() => app.unmount())
  const [period, title] = document.querySelectorAll('input')
  async function edit(input, value) {
    input.focus()
    input.value = value
    input.dispatchEvent(new window.Event('input'))
    poll()
    window.log()
    await nextTick()
    assert.equal(input.value, value)
    assert.equal(document.activeElement, input)
  }
  await edit(period, '')
  await edit(period, '2')
  await edit(period, '20')
  assert.equal(writes.length, 0)
  period.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }))
  await nextTick()
  assert.deepEqual(writes, [{ period: 20, title: 'old' }])
  await edit(period, '0')
  period.blur()
  await nextTick()
  assert.equal(period.value, '20')
  await edit(period, '5')
  period.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }))
  await nextTick()
  assert.equal(period.value, '20')
  assert.equal(writes.length, 1)
  await edit(title, 'new')
  title.dispatchEvent(new window.Event('change'))
  title.blur()
  await nextTick()
  assert.deepEqual(writes.slice(1), [{period:20, title:'new'}])
})

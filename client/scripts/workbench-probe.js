import { tabsStore as tabs } from '../src/renderer/src/stores/tabs'
import { chartHosts } from '../src/renderer/src/stores/chartHosts'
import { workspaceStore as ws } from '../src/renderer/src/stores/workspace'
import { leftDockStore } from '../src/renderer/src/stores/leftDock'
import { getLivePythonPlugins } from '../src/renderer/src/python/orchestrator'
import { modified } from '../src/renderer/src/stores/editorDocuments'
import trainingBars from '../../courses/candlestick-basics/data/train.json'
import { activeConfig, requestStudy } from '../src/renderer/src/stores/study'
import { dockLayout } from '../src/renderer/src/stores/dockLayout'
import { pluginKey } from '@tradecanvas/chart'
import { editor, Uri } from 'monaco-editor'

window.checkWorkbench = async () => {
  async function wait(label, check) {
    for (let i = 0; i < 160; i++) {
      const value = await check()
      if (value) return value
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw Error(label + ' · ' + document.body.innerText.slice(-620))
  }
  const button = name => [...document.querySelectorAll('button')].find(el =>
    el.getClientRects().length && !el.disabled && el.innerText.trim() === name)
  await wait('workspace', () => ws.state.indicators.length && ws.state.strategies.length)
  const path = ws.state.indicators.find(i => i.name === 'demo.py').path
  const tab = tabs.openChartTab('BTCUSDT', { paneMode: 'single', focus: true })
  const market = () => chartHosts.get(tab)?.getActiveChart?.() ?? chartHosts.get(tab)?.getActiveWidget?.()?.getChart()
  const chart = await wait('chart', market)
  await wait('sdk', async () => (await window.api.pythonGetStatus()).env.gateOpen)
  const bars = Array.from({ length: 80 }, (_, i) => {
    const open = 100 + i % 10 * 3
    return { time: Date.UTC(2024, 0, 1, i), open, high: open + 2, low: open - 1, close: open + 1, volume: 10 }
  })
  chart.setData(bars)
  chart.fitContent()
  const markers = new Set()
  for (const method of ['register', 'unregister']) {
    const original = chart.plugins[method].bind(chart.plugins)
    chart.plugins[method] = (plugin, ...rest) => {
      const key = typeof plugin === 'string' ? plugin : pluginKey(plugin)
      const result = original(plugin, ...rest)
      if (key?.includes('study-fill')) markers[method === 'register' ? 'add' : 'delete'](key)
      return result
    }
  }
  requestStudy('breakout.py')
  const pin = await wait('report', () => button('固定'))
  pin.click()
  await wait('pin', () => button('取消固定'))
  await wait('markers', () => markers.size === 2)
  ws.openEditorFile(path)
  const model = await wait('editor', () => editor.getModel(Uri.file(path)))
  const draft = '# unsaved-probe\n' + model.getValue()
  model.setValue(draft)
  await wait('dirty', () => modified(path))
  const layout = JSON.stringify(dockLayout)
  const data = JSON.stringify(chart.getData())
  tabs.openLearning(undefined, { id: 'candlestick-basics', title: '教学测试' })
  const book = tabs.state.activeTabId
  const next = await wait('open', () => document.querySelector('.reading footer button'))
  next.click()
  await wait('second', () => document.querySelectorAll('.reading canvas').length >= 4)
  document.querySelector('.reading figure button').click()
  tabs.setActive(tab)
  await wait('return', () => button('取消固定') && markers.size === 2)
  tabs.closeTab(book)
  await wait('release', () => !document.querySelector('.reading canvas'))
  if (market() !== chart || JSON.stringify(chart.getData()) !== data) throw Error('market changed')
  if (model.isDisposed() || model.getValue() !== draft || !modified(path)) throw Error('editor changed')
  if (JSON.stringify(dockLayout) !== layout) throw Error('dock changed')
  if (!button('取消固定') || markers.size !== 2) throw Error('report changed')
  chart.setData(trainingBars)
  requestStudy('shadow_hold.py', true)
  const lesson = await wait('course configuration', () => {
    const config = activeConfig.value
    return config?.strategy === 'shadow_hold.py' && config.schema && !config.busy && config
  })
  Object.assign(lesson.draft, { initialCash: 1000, feePercent: 0.1, slipPercent: 0, local: false })
  lesson.run()
  await wait('course fills', () => button('成交明细 5'))
  const trades = await wait('course trades', () => button('交易记录 2'))
  trades.click()
  await wait('course open position', () => document.body.innerText.includes('另有 1 笔未平仓'))
  // Use the same A segment for the chapter 3 parameter experiment.
  leftDockStore.openBuiltin('indicators')
  const toggle = await wait('indicator switch', () =>
    document.querySelector('.indicator-row input[aria-label*="long_shadow"]'))
  if (!toggle.checked) toggle.click()
  leftDockStore.openBuiltin('params')
  const field = await wait('ratio parameter', () => [...document.querySelectorAll('label.param')]
    .find(label => label.textContent.includes('下影线最少为实体的倍数'))?.querySelector('input'))
  const verifyHits = expected => wait('ratio hits ' + expected, () => {
    const plugins = getLivePythonPlugins(chart)
    const study = plugins && [...plugins.values()].find(p => p.descriptor.name === '长下影线练习')
    return study?.series.signal?.filter(value => value != null).length === expected
  })
  await verifyHits(6)
  for (const [ratio, count] of [[3, 3], [2, 6]]) {
    field.value = String(ratio)
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.dispatchEvent(new Event('change', { bubbles: true }))
    await verifyHits(count)
  }
  await window.api.pythonStop()
  return 'Workbench OK: 80 bars, pinned report, fill plugins, unsaved model, Dock, ratio hits 6/3/6, chapter 19: 5 fills / 2 closed / 1 open'
}

import { tabsStore as tabs } from '../src/renderer/src/stores/tabs'
import { chartHosts } from '../src/renderer/src/stores/chartHosts'
import { workspaceStore as ws } from '../src/renderer/src/stores/workspace'
import { leftDockStore } from '../src/renderer/src/stores/leftDock'
import { getLivePythonPlugins } from '../src/renderer/src/python/orchestrator'
import { languageStatus } from '../src/renderer/src/stores/language'
import { modified } from '../src/renderer/src/stores/editorDocuments'
import trainingBars from '../../courses/candlestick-basics/data/train.json'
import { openApplication } from '../src/renderer/src/application/workbench'
import { activeConfig, requestStudy, activeSource } from '../src/renderer/src/stores/study'
import { dockLayout } from '../src/renderer/src/stores/dockLayout'
import { Chart, overlayScale, pluginKey } from '@tradecanvas/chart'
import { editor, Uri } from 'monaco-editor'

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

window.trackLessonBars = () => {
  const original = Chart.prototype.setData
  window.lessonLengths = []
  Chart.prototype.setData = function (bars, ...args) {
    window.lessonLengths.push(bars.length)
    return original.call(this, bars, ...args)
  }
}
window.openExerciseBook = async () => {
  await wait('workspace ready', () => ws.state.current && tabs.state.workspacePath)
  tabs.openLearning(undefined, { id: 'price-structure', title: '第二册' })
}
window.closeExerciseBook = () => tabs.closeTab(tabs.state.activeTabId)

window.checkWorkbench = async () => {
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
  const surface = document.querySelector('.learning')
  const canvas = surface.querySelector('canvas')
  const focusToggle = surface.querySelector('.focus-toggle')
  for (let i = 0; i < 20; i++) {
    focusToggle.click()
    await Promise.resolve()
    focusToggle.click()
    await Promise.resolve()
  }
  focusToggle.click()
  await wait('focused', () => surface.classList.contains('focused'))
  if (canvas !== surface.querySelector('canvas')) throw Error('focus remounted the plot')
  surface.querySelector('figure .expand').click()
  await wait('zoom', () => surface.querySelector('dialog:modal'))
  tabs.setActive(tab)
  await wait('return', () => button('取消固定') && markers.size === 2)
  if (document.querySelector('dialog:modal,.learning.focused')) throw Error('reader leaked to chart')
  tabs.setActive(book)
  await wait('back to focused book', () => surface.classList.contains('focused'))
  focusToggle.click()
  await wait('normal layout', () => !surface.classList.contains('focused'))
  tabs.setActive(tab)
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

window.checkResearch = async cases => {
  await wait('workspace', () => ws.state.indicators.length && ws.state.strategies.length)
  await wait('sdk', async () => (await window.api.pythonGetStatus()).env.gateOpen)
  const open = async timeframe => {
    const tab = tabs.openChartTab('BTCUSDT', { paneMode: 'single', focus: true, timeframe, forceNew: true })
    return wait('chart', () => chartHosts.get(tab)?.getActiveChart?.() ?? chartHosts.get(tab)?.getActiveWidget?.()?.getChart())
  }
  let chart = await open('1h')
  chart.setData(cases.find(c => c.name === 'signals').rows)
  for (const [feePercent, slipPercent, equity] of [[0.1, 0, '996.48'], [0, 0, '997.00'], [0.1, 0.1, '995.97']]) {
    requestStudy('shadow_hold.py', true)
    const lesson = await wait('strategy', () => {
      const config = activeConfig.value
      return config?.strategy === 'shadow_hold.py' && config.schema && !config.busy && config
    })
    Object.assign(lesson.draft, { initialCash: 1000, feePercent, slipPercent, local: false })
    lesson.run()
    const decision = await wait('decisions', () => button('决策记录 12'))
    decision.click()
    await wait('decision rows', () => document.querySelectorAll('table.decisions tbody tr').length === 12)
    button('成交明细 5').click()
    await wait('fill prices', () => [...document.querySelectorAll('.scroll table')].some(table => {
      if (!table.innerText.includes('成交时间') || table.rows.length !== 6) return false
      return [104, 103, 102, 102, 105].every((open, i) => {
        const row = table.rows[i + 1].cells
        const price = open * (1 + (i % 2 ? -1 : 1) * slipPercent / 100)
        return Number(row[3].innerText) === open && Number(row[5].innerText) === 1 &&
          Math.abs(Number(row[4].innerText) - price) < 1e-7
      })
    }))
    ;(await wait('overview', () => button('绩效概览'))).click()
    await wait('equity ' + equity, () => [...document.querySelectorAll('strong')].some(el => el.innerText === equity && el.parentElement.innerText.includes('期末权益')))
    ;(await wait('trades', () => button('交易记录 2'))).click()
    await wait('position', () => document.body.innerText.includes('另有 1 笔未平仓'))
    console.log('[research] equity ' + equity)
  }
  let daily = false
  let count = 0
  const cells = drawings => drawings.map(d => d.cells?.map(c => c.text))
  for (const c of cases) {
    console.log('[research] ' + c.name + ' ' + c.sample)
    if (daily !== c.daily) {
      daily = c.daily
      chart = await open(daily ? '1d' : '1h')
    }
    chart.setData(c.rows)
    chart.fitContent()
    const toggle = () => {
      leftDockStore.openBuiltin('indicators')
      return wait('toggle ' + c.name, () => document.querySelector('.indicator-row input[aria-label$=" ' + c.name + '.py"]'))
    }
    const plugin = () => [...(getLivePythonPlugins(chart)?.values() ?? [])].find(p => p.descriptor.name === c.title)
    const input = await toggle()
    input.closest('.indicator-row').click()
    if (!input.checked) input.click()
    leftDockStore.openBuiltin('params')
    for (const step of c.steps) {
      for (const [key, value] of Object.entries(step.change)) {
        const field = await wait(key, () => [...document.querySelectorAll('label.param')]
          .find(el => el.textContent.includes(c.labels[key]))?.querySelector('input'))
        if (typeof value === 'boolean') {
          if (field.checked !== value) field.click()
        } else {
          field.value = String(value)
          for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }))
        }
      }
      await wait(c.name + JSON.stringify(step.change), () => {
        const p = plugin()
        return p && Object.entries(step.series).every(([key, arr]) =>
          p.series[key]?.length === arr.length && arr.every((v, i) => {
            const actual = p.series[key][i]
            return v === actual || (v != null && actual != null && Math.abs(actual - v) < 1e-8)
          })) && JSON.stringify(cells(p.rawDrawings)) === JSON.stringify(cells(step.drawings))
      }).catch(err => {
        console.error('actual ' + JSON.stringify(plugin()?.series)?.slice(0, 220))
        console.error('expected ' + JSON.stringify(step.series).slice(0, 220))
        throw err
      })
      count++
    }
    const off = await toggle()
    off.click()
    await wait('disable ' + c.name, () => !off.checked)
  }
  await window.api.pythonStop()
  return 'Research OK ' + cases.length + ' cases / ' + count + ' steps / 3 backtests'
}

// The main process sends a real mouse click at the returned switch center.
let marketTab
window.checkOnboarding = async (step, name) => {
  const show = selector => [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length)
  const click = async label => (await wait(label, () => button(label))).click()
  if (step === 'drawing') {
    tabs.openLearning(undefined, { id: 'price-structure', title: '第二册' })
    await click('专注阅读')
    const original = Chart.prototype.setData
    try {
      Chart.prototype.setData = function (bars) {
        if (bars.length === 9 && bars[2].low === 100 && bars[6].low === 104) {
          this.plugins.register({ kind: 'overlay', plugin: { descriptor: { id: 'b04-test', name: 'B04' },
            render(_, ctx) {
              const scale = overlayScale(ctx)
              window.b04 = [2, 4, 6].map(i => ({ x: scale.indexToX(i), y: scale.priceToY(98 + i) }))
            }
          } })
        }
        return original.call(this, bars)
      }
      await click('4 · 趋势线和通道')
      await wait('B04 ready', () => show('.focused article h1')[0]?.innerText === '趋势线和通道')
      await click('作图 · 0')
      show('.drawing-rail [aria-label="线条工具"]')[0].click()
      await click('射线')
      await click('放大')
      await wait('B04 projected coordinates', () => window.b04)
    } finally { Chart.prototype.setData = original }
    return
  }
  if (step === 'start') {
    await wait('files', () => ws.state.indicators.some(f => f.name === 'vegas.py'))
    leftDockStore.hydrateFromDisk({
      type: 'split', id: 'test', direction: 'horizontal', sizes: [43, 38, 19],
      children: ['indicators', 'params', 'strategies'].map(kind => ({
        type: 'leaf', id: 'leaf-' + kind, activeTabId: kind, tabs: [{ id: kind, kind }]
      }))
    })
    marketTab = tabs.openChartTab('BTCUSDT', { paneMode: 'single', focus: true, timeframe: '1h', forceNew: true })
    const chart = await wait('chart', () => chartHosts.get(marketTab)?.getActiveChart?.() ?? chartHosts.get(marketTab)?.getActiveWidget?.()?.getChart())
    await wait('sdk', async () => (await window.api.pythonGetStatus()).env.gateOpen)
    chart.setData(trainingBars)
    const vegas = await wait('Vegas', () => document.querySelector('input[aria-label$=" vegas.py"]'))
    if (!vegas.checked) vegas.click()
    await wait('language server', () => languageStatus.value?.state === 'ready')
    await wait('Vegas group', () => show('.card-title').some(el => el.innerText.includes('Vegas')))
    tabs.openLearning()
    await wait('books', () => show('label.book').length === 5)
    for (const selector of ['label.book', 'div.book']) {
      const titles = show(selector + ' strong').map(el => el.innerText)
      if (!['第一册', '第二册', '第三册', '旧版综合教程'].every((s,i) => titles[i]?.includes(s)))
        throw Error('order ' + titles)
    }
    return
  }
  if (step === 'extract') {
    tabs.openLearning(undefined, { id: 'hivelogic-research', title: '第三册' })
    const source = await wait('example', () => show('article details pre')[0]?.closest('details'))
    if (!button('退出专注')) await click('专注阅读')
    source.open = true
    await wait('chart labels', () => show('.plot').some(p => p.textContent.includes('方向键')))
    const plot = show('.plot')[0]
    if (plot.textContent.includes('Arrow keys') || plot.textContent.includes('VOL') ||
        !['开盘', '最高', '最低', '收盘', '成交量'].every(label => plot.textContent.includes(label))) {
      throw Error('Untranslated chart labels')
    }
    const search = show('.panel-list input[type=search]')[0]
    search.value = 'vegas'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await click('提取到个人指标…')
    const field = await wait('filename', () => show('article form input')[0])
    field.value = name
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await click('确认复制')
    const toggle = await wait('highlight ' + name, () => show('.indicator-row.extracted input')
      .find(el => el.getAttribute('aria-label').endsWith(' ' + name)))
    if (toggle.checked) throw Error('auto-enabled')
    if (button('退出专注')) throw Error('extracted indicator still covered')
    const rect = toggle.getBoundingClientRect()
    const x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2)
    if (document.elementFromPoint(x, y) !== toggle) throw Error('switch covered at ' + [x,y])
    return { x, y }
  }
  await wait('mouse switch ' + name, () => ws.state.enabledIndicatorPaths.some(p => p.endsWith(name)))
  tabs.setActive(marketTab)
  const visibleCard = title => show('.params-host .card').some(card => {
    if (!card.innerText.includes(title)) return false
    const outer = card.parentElement.getBoundingClientRect()
    const input = card.querySelector('input').getBoundingClientRect()
    return input.top >= outer.top && input.bottom <= outer.bottom
  })
  await wait('scroll to ' + name, () => visibleCard(name.slice(0,-3)))
  const vegas = show('.indicator-name').find(el => el.title === 'vegas.py')
  vegas.click()
  await wait('reselect Vegas', () => visibleCard('Vegas'))
  const errors = count => document.body.innerText.includes('问题 ' + count + ' · 错误 ' + count)
  await wait('clean personal indicators', () => errors(0))
  if (name === 'zz_shadow.py') {
    const path = ws.state.indicators.find(f => f.name === name).path
    ws.openEditorFile(path)
    const model = await wait('personal script', () => editor.getModel(Uri.file(path)))
    const source = model.getValue()
    model.setValue(source + '\nwrong: int = "oops"\n')
    await wait('personal diagnostic', () => errors(1))
    model.setValue(source)
    await wait('diagnostic cleared', () => errors(0))
  }
  return 'OK'
}

// Keep in sync with test_breakout_four_outcomes in sdk/tests/test_study.py.
window.checkBreakout = async () => {
  await wait('workspace', () => ws.state.strategies.length)
  const tab = tabs.openChartTab('BTCUSDT', { paneMode: 'single', focus: true })
  const chart = await wait('chart', () => chartHosts.get(tab)?.getActiveChart?.() ?? chartHosts.get(tab)?.getActiveWidget?.()?.getChart())
  await wait('sdk', async () => (await window.api.pythonGetStatus()).env.gateOpen)
  const bars = breakoutBars()
  chart.setData(bars)
  chart.fitContent()
  requestStudy('breakout.py')
  const decisions = await wait('77 decisions', () => button('决策记录 77'))
  decisions.click()
  const filter = (name, value) => {
    const select = document.querySelector('select[aria-label="' + name + '筛选"]')
    if (!select) throw Error('missing filter ' + name)
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const rows = () => [...document.querySelectorAll('.decisions tbody tr')]
  await wait('first page', () => rows().length === 50)
  filter('价格突破', '1')
  await wait('exact matches', () => rows().length === 4)
  const cases = [['上涨', 3, 111], ['持平', 49, 110], ['下跌', 60, 100], ['后续不足', 79, '—']]
  let cursor
  chart.on('crosshairSync', ({ payload }) => { cursor = payload })
  const visible = time => {
    const range = chart.getVisibleTimeRange()
    return range && range.from <= time && time <= range.to
  }
  for (const [label, i, later] of cases) {
    filter('后续表现', label)
    const row = await wait(label, () => rows().length === 1 && rows()[0].querySelector('.forward').innerText.includes(label) && rows()[0])
    if (!row.innerText.includes('110 → ' + later)) throw Error(row.innerText)
    const time = bars[i].time
    const start = i < 40 ? 60 : 0
    chart.setVisibleRange(bars[start].time, bars[start + 10].time)
    await wait('off screen ' + label, () => !visible(time))
    row.querySelector('button').click()
    await wait('locate ' + label, () => cursor?.barIndex === i && cursor.bar?.time === time &&
      cursor.bar.close === 110 && visible(time) && row.classList.contains('focused'))
  }
  button('清空筛选').click()
  await wait('reset', () => rows().length === 50 && cursor?.barIndex === null)
  return 'Breakout OK: 4/77 matches, up/flat/down/incomplete → bars 4/50/61/80'
}

// Same synthetic closes as sdk/tests/test_s1_pine.py.
window.checkPineSamples = async () => {
  await wait('workspace', () => ws.state.strategies.length >= 3)
  const tab = tabs.openChartTab('BTCUSDT', { paneMode: 'single', timeframe: '1h', focus: true })
  const chart = await wait('chart', () => chartHosts.get(tab)?.getActiveChart?.() ?? chartHosts.get(tab)?.getActiveWidget?.()?.getChart())
  await wait('sdk', async () => (await window.api.pythonGetStatus()).env.gateOpen)
  async function run(name, closes, count, fills) {
    chart.setData(closes.map((close, i) => ({
      time: Date.UTC(2024, 0, 1, i), open: close, close, high: 200, low: 100, volume: 100
    })))
    chart.fitContent()
    requestStudy(name)
    const decisions = await wait(name, () => button('决策记录 ' + count))
    if (!button('成交明细 ' + fills)) throw Error('Unexpected fills: ' + name)
    decisions.click()
    return wait(name + ' rows', () => {
      const rows = [...document.querySelectorAll('.decisions tbody tr')].filter(row => row.getClientRects().length)
      return rows.length === count && rows
    })
  }
  const signals = await run('s1_stochastic.py', [...Array(18).fill(150), 190, 110], 2, 0)
  for (const [i, label] of ['多头信号', '空头信号'].entries()) {
    const met = [...signals[i].querySelectorAll('.met')].map(el => el.parentElement.innerText)
    if (!met.some(text => text.includes(label))) throw Error(signals[i].innerText)
  }
  const rows = await run('s1_vegas.py', [150, 150, 150, 160, 160, 120, 120], 6, 2)
  for (const [i, side, price] of [[2, '买入', 160], [4, '卖出', 120]]) {
    if (!rows[i].innerText.includes(side) || !rows[i].innerText.includes('成交价 ' + price)) throw Error(rows[i].innerText)
  }
  return 'S1 Pine OK: stochastic long/short signals without fills, Vegas buy1 entry and exit'
}

function breakoutBars() {
  const closes = Array(80).fill(100)
  closes.fill(110, 3, 9).fill(110, 49, 55)
  closes[8] = 111
  closes[60] = closes[79] = 110
  return closes.map((close, i) => ({
    time: Date.UTC(2024, 0, 1, i), open: close, high: close + 1, low: close - 1, close, volume: 10
  }))
}

window.checkApplication = async () => {
  await wait('workspace', () => ws.state.current && tabs.state.workspacePath)
  const id = tabs.openChartTab('BTCUSDT', { paneMode: 'grid', gridLayout: '1x2', forceNew: true, focus: true })
  const host = await wait('grid', () => chartHosts.get(id)?.cellCount() === 2 && chartHosts.get(id))
  const [first, second] = [0, 1].map(i => host.widgetAt(i).getChart())
  const bars = breakoutBars()
  first.setData(bars)
  second.setData(bars.map(b => ({ ...b, volume: 20 })))
  host.activateCell(0)
  first.setVisibleRange(bars[0].time, bars[12].time)
  second.fitContent()
  await wait('offscreen', () => first.getVisibleTimeRange()?.to < bars[60].time)
  const api = openApplication(['read', 'locate'])
  const started = performance.now()
  const call = (name, args = {}) => {
    const res = api.call(name, args)
    if (!res.ok) throw Error(name + ' ' + JSON.stringify(res.error))
    return res.data
  }
  const check = (ok, message) => { if (!ok) throw Error(message) }
  const active = () => call('app_context').activeChartRef
  const chartRef = active()
  const list = call('chart_list').charts
  const cell = list.find(c => c.chartRef === chartRef)
  check(cell.cell === activeSource().cell && cell.market.symbol === activeSource().symbol, 'GUI market mismatch')
  const snap = call('market_bars', { chartRef })
  check(snap.total === 80 && snap.bars.every((bar, i) => bar.time === bars[i].time &&
    bar.close === bars[i].close && bar.volume === 10 && bar.closed), 'wrong series')
  const request = { chartRef, snapshotRef: snap.snapshotRef, expectedRevision: snap.revision,
    timeMs: bars[60].time, requestId: 'locate-61' }
  host.activateCell(1)
  await wait('second cell', () => activeSource().cell === 1)
  check(active() !== chartRef && call('market_bars', { chartRef: active() }).bars[0].volume === 20, 'cell alias')
  check(api.call('chart_locate', request).error?.code === 'NOT_READY', 'focus stolen')
  host.activateCell(0)
  await wait('first cell', () => active() === chartRef)
  const other = JSON.stringify(second.getVisibleTimeRange())
  const before = JSON.stringify(first.getVisibleTimeRange())
  check(api.call('chart_locate', { ...request, timeMs: request.timeMs + 1 }).error?.code === 'BAR_NOT_LOADED',
    'missing time accepted')
  check(JSON.stringify(first.getVisibleTimeRange()) === before, 'clamped missing time')
  let cursor
  const read = ({ payload }) => { cursor = payload }
  first.on('crosshairSync', read)
  try {
    const result = call('chart_locate', request)
    check(cursor?.barIndex === 60 && cursor.bar?.time === request.timeMs && cursor.bar.close === 110 &&
      result.matchedTimeMs === cursor.bar.time && result.close === 110, 'wrong cursor ' + JSON.stringify(cursor))
    await wait('visible', () => first.getVisibleTimeRange().to >= request.timeMs &&
      first.getVisibleTimeRange().from <= request.timeMs)
    check(JSON.stringify(second.getVisibleTimeRange()) === other, 'other viewport changed')
    first.setData(bars.map((b, i) => i === 60 ? { ...b, close: 109 } : b))
    check(call('market_bars', { snapshotRef: snap.snapshotRef }).bars[60].close === 110, 'snapshot mutated')
    check(api.call('chart_locate', { ...request, requestId: 'revised' }).error?.code === 'DATA_CHANGED', 'revision ignored')
  } finally {
    first.off('crosshairSync', read)
    api.close()
  }
  check(api.call('chart_list', {}).error?.code === 'PERMISSION_DENIED', 'closed session accepted')
  return 'Application OK: two cells, 80 bars, cursor #61, missing time, revised close, session closed in ' +
    Math.round(performance.now() - started) + ' ms'
}

window.prepareMcp = async (cell, grant, cutoff) => {
  await wait('workspace', () => ws.state.current && tabs.state.workspacePath)
  const id = tabs.openChartTab('BTCUSDT', { paneMode: 'grid', gridLayout: '1x2', forceNew: true, focus: true })
  const host = await wait('grid', () => chartHosts.get(id)?.cellCount() === 2 && chartHosts.get(id))
  const target = host.widgetAt(cell).getChart()
  const other = host.widgetAt(1-cell).getChart()
  const shift = cell ? (50 + Math.floor(Math.random() * 300)) * 86400000 : 0
  const bars = breakoutBars().map(b => ({ ...b, time: b.time + shift }))
  target.setData(cutoff ? bars.slice(0, 61) : bars)
  const reference = breakoutBars().slice(0, 40)
  other.setData(reference)
  host.activateCell(cell)
  target.setVisibleRange(bars[0].time, bars[12].time)
  // Keep both ranges explicit. fitContent can move the left edge when the
  // price axis settles at fractional display scaling on Windows.
  other.setVisibleRange(reference[8].time, reference[20].time)
  await wait('offscreen', () => target.getVisibleTimeRange()?.to < bars[60].time && activeSource().cell === cell)
  await new Promise(resolve => setTimeout(resolve, 800))
  const untouched = JSON.stringify(other.getVisibleTimeRange())
  const before = JSON.stringify(target.getVisibleTimeRange())
  const button = name => document.querySelector('[data-mcp="' + name + '"]')
  await wait('MCP button', () => button('open'))
  button('open').click()
  await wait('ready for pairing', () => button('pair'))
  button('pair').click()
  const code = await wait('profile', () => button('grant')?.closest('dialog').querySelector('code').textContent)
  const log = button('grant').closest('dialog').querySelector('pre')
  const trace = new MutationObserver(() => console.log('[research] ' + log.textContent.split('\n').slice(-1)[0] + ' ' + log.textContent.split('\n')[0]))
  trace.observe(log, { subtree: true, childList: true, characterData: true })
  let hit, hits = 0
  target.on('crosshairSync', ({payload}) => {
    if (payload.bar) { hit = payload.bar; hits++ }
  })
  window.grantMcp = () => {
    if (JSON.stringify(target.getVisibleTimeRange()) !== before) throw Error('moved before grant')
    button('grant').click()
  }
  if (grant) window.grantMcp()
  button('hide').click()
  window.mcpEvidence = async () => {
    await wait('closed', () => button('pair'))
    trace.disconnect()
    const range = target.getVisibleTimeRange()
    if (cutoff) {
      if (hits || JSON.stringify(range) !== before || JSON.stringify(other.getVisibleTimeRange()) !== untouched)
        throw Error('Read-only query moved a chart')
      return bars[60].time
    }
    if (hits !== 1 || hit?.time !== bars[60].time || hit.close !== 110 ||
        range.to < hit.time || range.from > hit.time || JSON.stringify(other.getVisibleTimeRange()) !== untouched)
      throw Error('MCP cursor or viewport mismatch: ' + JSON.stringify({hits,hit,range,untouched, after: other.getVisibleTimeRange()}))
    return hit.time
  }
  return code.split(' ')[1]
}

// Isolated, offline feed and independent observer for the MCP tools suite.
window.prepareTools = async () => {
  await wait('workspace', () => ws.state.current && tabs.state.workspacePath && ws.state.pythonStatus === 'running')
  const original = tabs.openChartTab('BTCUSDT', { forceNew: true, focus: true })
  const oldChart = await wait('original', () => chartHosts.get(original)?.widgetAt(0)?.getChart())
  oldChart.setData(breakoutBars())
  const ids = tabs.chartTabs.value.map(tab => tab.id)
  const button = name => document.querySelector('[data-mcp="' + name + '"]')
  button('open').click()
  button('pair').click()
  const code = await wait('pairing', () => button('grant')?.closest('dialog').querySelector('code').textContent)
  const log = button('grant').closest('dialog').querySelector('pre')
  const trace = new MutationObserver(() => console.log('[research] ' + log.textContent.split('\n').at(-1)))
  trace.observe(log, { subtree: true, childList: true, characterData: true })
  for (const name of ['open-chart','annotate','indicators']) {
    button(name).click()
    await wait(name, () => button(name).disabled)
  }
  button('hide').click()
  const bars = breakoutBars().map(({time},i) => ({
    time, open: 99+i, high: 101+i, low: 98+i, close: 100+i, volume: 10
  }))
  let target, personal, registered = 0, removed = 0, rendered = 0
  let lineOK = false, boxOK = false
  const timer = setInterval(() => {
    const tab = tabs.chartTabs.value.find(t => !ids.includes(t.id))
    if (!tab) return
    target = chartHosts.get(tab.id)?.widgetAt(0)?.getChart()
    if (!target) return
    clearInterval(timer)
    target.setData(bars)
    target.fitContent()
    personal = target.addDrawing({ type: 'horizontalLine', anchors: [{ time: bars[1].time, price: 127 }] })
    for (const method of ['register','unregister']) {
      const original = target.plugins[method].bind(target.plugins)
      target.plugins[method] = (p, ...rest) => {
        const key = typeof p === 'string' ? p : pluginKey(p)
        if (key?.includes('task-notes-')) {
          if (method === 'register') {
            registered++
            const render = p.plugin.render
            p.plugin.render = (ctx, frame) => {
              rendered++
              const scale = overlayScale(frame)
              const x = scale.indexToX(78), u = scale.indexToX(79)
              const y = price => scale.priceToY(price)
              let start
              const proxy = new Proxy(ctx, { set(obj, key, value) {
                return Reflect.set(obj, key, value, obj)
              }, get(obj, key) {
                const value = obj[key]
                if (typeof value !== 'function') return value
                return (...args) => {
                  const [a,b,w,h] = args
                  if (key === 'moveTo') start = [a,b]
                  if (key === 'lineTo' && start) {
                    lineOK ||= (start[0] === x && start[1] === y(178) && a === u && b === y(179)) ||
                      (start[0] === u && start[1] === y(179) && a === x && b === y(178))
                  }
                  if (key === 'strokeRect') boxOK ||= Math.abs(Math.min(a,a+w)-x) < 0.01 &&
                    Math.abs(Math.max(a,a+w)-u) < 0.01 && Math.abs(Math.min(b,b+h)-y(180)) < 0.01 &&
                    Math.abs(Math.max(b,b+h)-y(176)) < 0.01
                  return value.apply(obj, args)
                }
              } })
              try { return render(proxy, frame) }
              catch (err) { console.error('render failed', err.message); throw err }
            }
          } else removed++
        }
        return original(p, ...rest)
      }
    }
  }, 10)
  window.mcpEvidence = async () => {
    await wait('closed', () => button('pair'))
    trace.disconnect()
    const source = activeSource()
    if (source.symbol !== 'ETHUSDT' || source.exchange !== 'binance' || source.product !== 'spot' ||
        source.timeframe !== '1h' || tabs.chartTabs.value.length !== ids.length + 1 ||
        oldChart.getSymbol() !== 'BTCUSDT' || oldChart.getData()[60]?.close !== 110) throw Error('market or old chart changed')
    if (!personal || !target.getDrawings().some(d => d.id === personal) ||
        !lineOK || !boxOK || !registered || !rendered || registered !== removed || target.plugins.list().some(p => pluginKey(p).includes('task-notes-')))
      throw Error('layer isolation ' + JSON.stringify({registered,rendered,removed,personal,lineOK,boxOK}))
    const sma = target.getActiveIndicators().find(i => i.id === 'demo_sma')
    const value = target.getIndicatorOutput(sma.instanceId, { drawn: true })?.series?.at(-1)?.sma
    if (value !== 169.5 || sma.params.length !== 20) throw Error('wrong chart SMA ' + value)
    console.log('[research] layers ' + registered + '/' + removed + ', rendered ' + rendered + ', line and rectangle coordinates verified, user drawing retained')
    return { symbol: source.symbol, length: 20, sma: value, removed: 2 }
  }
  return code.split(' ')[1]
}

import { reports as sharedReports } from '../src/renderer/src/application/reports'
import { byFile } from '../src/renderer/src/stores/problems'
import { layoutStore } from '../src/renderer/src/stores/layout'

window.prepareContext = async real => {
  await wait('workspace', () => ws.state.strategies.length && ws.state.indicators.length && ws.state.pythonStatus === 'running')
  const start = Date.UTC(2024,0,1)
  const hour = 3600000
  async function run(bars) {
    const id = tabs.openChartTab('BTCUSDT', { forceNew: true, focus: true })
    const chart = await wait('mounted', () => chartHosts.get(id)?.getActiveChart?.())
    chart.setData(bars)
    chart.fitContent()
    requestStudy('breakout.py')
    await wait('report ' + bars.length, () => [...sharedReports.values()].find(e => e.chart === chart))
    return { id, chart }
  }
  const full = await run(breakoutBars())
  const pin = await wait('pin', () => button('固定'))
  pin.click()
  await wait('pinned', () => [...sharedReports.values()].some(e => e.pinned()))
  const closes = [98,99,97,100,102,104,98,100,...Array(11).fill(100),110]
  const short = await run(closes.map((close,i) => {
    const open = ({5:100,7:110})[i] ?? close
    return { time:start + i*hour, open, high:Math.max(open,close)+1, low:Math.min(open,close)-1, close, volume:100 }
  }))
  const path = ws.state.indicators.find(i => i.name === 'demo.py').path
  ws.openEditorFile(path)
  const model = await wait('editor', () => editor.getModel(Uri.file(path)))
  const disk = model.getValue()
  const variable = 'missing_' + Math.floor(Math.random()*100000)
  const length = 22 + Math.floor(Math.random()*30)
  const text = '# unsaved-probe\n' + disk.replace('Int(20,', 'Int(' + length + ',') +
    '\nprobe = ' + variable + '\napi_key = "should-not-leak"\n'
  model.setValue(text)
  const view = await wait('editor view', () => editor.getEditors().find(e => e.getModel() === model))
  view.setSelection({startLineNumber:1,startColumn:1,endLineNumber:2,endColumn:1})
  await wait('language diagnostics', () => byFile.get(path)?.some(p => p.message.includes(variable)))
  layoutStore.appendLog('probe at ' + path, { file: path, line: 1 })
  layoutStore.appendLog('x'.repeat(1500), { file: path, line: 2 })
  layoutStore.appendLog('api_key=should-not-leak', { file: path, line: 3 })
  const ctl = name => document.querySelector('[data-mcp="' + name + '"]')
  ctl('open').click()
  ctl('pair').click()
  const code = await wait('pair', () => ctl('grant')?.closest('dialog').querySelector('code').textContent)
  const log = ctl('grant').closest('dialog').querySelector('pre')
  const trace = new MutationObserver(() => console.log('[research] ' + log.textContent.split('\n').at(-1)))
  trace.observe(log, { childList:true, characterData:true, subtree:true })
  const boxes = document.querySelectorAll('[data-mcp="report"]')
  if (boxes.length !== 2) throw Error('expected two reports, got ' + boxes.length)
  for (const box of boxes) {
    box.click()
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  await wait('selected', () => !ctl('reports').disabled)
  for (const name of ['reports','disk',real ? 'draft' : 'selection','diagnostics','grant']) {
    if (!ctl(name)) throw Error('missing control ' + name)
    ctl(name).click()
    await wait(name, () => ctl(name).disabled)
  }
  ctl('hide').click()
  const hits = []
  const wanted = real ? [5,6] : [5,6,4,50,61,80]
  for (const {chart} of [full,short]) chart.on('crosshairSync', ({payload}) => {
    if (!payload.bar) return
    hits.push((payload.bar.time-start)/hour + 1)
    // The test controller supplies one separate grant per expected location.
    if (hits.length < wanted.length) void wait('consumed', () => !ctl('grant').disabled)
      .then(() => ctl('grant').click())
  })
  window.switchReport = () => tabs.setActive(full.id)
  window.mcpEvidence = async () => {
    await wait('closed', () => ctl('pair'))
    trace.disconnect()
    if (JSON.stringify(hits) !== JSON.stringify(wanted)) throw Error('cursor mismatch ' + hits)
    if (real && (!modified(path) || model.getValue() !== text || await window.api.readTextFile(path) !== disk))
      throw Error('draft or disk modified')
    console.log('[research] independent hits ' + hits)
    return { signalMs:start+4*hour, fillMs:start+5*hour, repeatStatus:'already_long', lastStatus:'no_next_open',
      disk:20, draft:length, undefinedName:variable }
  }
  return code.split(' ')[1]
}

// A real editor model, a private draft and a chart with a shifted time origin.
window.prepareLab = async real => {
  await wait('workspace', () => ws.state.indicators.some(i => i.name === 'broken.py') && ws.state.pythonStatus === 'running')
  const id = tabs.openChartTab('BTCUSDT', {forceNew:true, focus:true})
  const chart = await wait('lab chart', () => chartHosts.get(id)?.getActiveChart?.())
  const start = Date.UTC(2024,0,1) + Math.floor(Math.random()*200)*86400000
  const bars = Array.from({length:80},(_,i)=>{
    const close = i === 60 || i === 79 ? 110 : 100
    return {time:start+i*3600000,open:close,high:close+1,low:close-1,close,volume:5}
  })
  chart.setData(bars)
  chart.fitContent()
  let frames = 0, last = false
  const register = chart.plugins.register.bind(chart.plugins)
  chart.plugins.register = (p,...args) => {
    if (pluginKey(p).includes('lab-sma-')) {
      const render = p.plugin.render
      p.plugin.render = (ctx,frame) => {
        const scale = overlayScale(frame)
        const line = ctx.lineTo
        ctx.lineTo = function(x,y) {
          if (Math.abs(x-scale.indexToX(79))<0.01 && Math.abs(y-scale.priceToY(101))<0.01) last = true
          return line.call(this,x,y)
        }
        try { render(ctx,frame); frames++ } finally { ctx.lineTo = line }
      }
    }
    return register(p,...args)
  }
  const path = ws.state.indicators.find(i=>i.name==='broken.py').path
  ws.openEditorFile(path)
  const model = await wait('lab model',()=>editor.getModel(Uri.file(path)))
  const draft = model.getValue()+'\n# unsaved-probe\n'
  model.setValue(draft)
  const view = await wait('lab view',()=>editor.getEditors().find(e=>e.getModel()===model))
  view.setPosition({lineNumber:4,column:2})
  await wait('lab diagnostics',()=>byFile.get(path)?.some(p=>p.message.includes('smx')))
  const ctl = name=>document.querySelector('[data-mcp="'+name+'"]')
  ctl('open').click()
  ctl('pair').click()
  const code = await wait('lab pair',()=>ctl('grant')?.closest('dialog').querySelector('code').textContent)
  const log = ctl('grant').closest('dialog').querySelector('pre')
  let cancelled = false, restored = false
  const trace = new MutationObserver(()=>{
    const lines = log.textContent.split('\n')
    cancelled ||= lines.some(line => /^run_get OK .* cancelled$/.test(line))
    restored ||= lines.some(line => /^change_revert OK .* reverted$/.test(line))
    console.log('[research] '+lines.at(-1))
  })
  trace.observe(log,{childList:true,characterData:true,subtree:true})
  for(const name of ['disk','diagnostics','write','execute']){
    ctl(name).click()
    await wait('grant '+name,()=>ctl(name).disabled)
  }
  ctl('hide').click()
  tabs.setActive(id)
  window.editLab = ()=>model.setValue(draft+'# later')
  window.mcpEvidence = async ()=>{
    await wait('lab closed',()=>ctl('pair'))
    trace.disconnect()
    if(!cancelled || !restored) throw Error('missing run or recovery receipt '+JSON.stringify({cancelled,restored}))
    if(!frames || !last || chart.plugins.list().some(p=>pluginKey(p).includes('lab-sma-')))
      throw Error('lab layer '+JSON.stringify({frames,last}))
    ws.openEditorFile(path)
    const active = await wait('restore view',()=>editor.getEditors().find(e=>e.getModel()===model))
    if(model.getValue() !== (real?draft:draft+'# later') || (real && active.getPosition().lineNumber!==4))
      throw Error('draft or cursor changed')
    console.log('[research] verified SMA final point, clean layers, original draft, frames '+frames)
    return {typo:'smx',sma:101,rendered:true,cancelled,decisions:77,fills:2,equity:'999.000',restored}
  }
  return code.split(' ')[1]
}

// Reuse the same two live charts for every connection. Count only the
// listeners installed after both charts and the editor have settled.
window.prepareStability = async () => {
  await wait('workspace', () => ws.state.pythonStatus === 'running' && ws.state.indicators.some(i=>i.name==='demo.py'))
  const path = ws.state.indicators.find(i=>i.name==='demo.py').path
  ws.openEditorFile(path)
  const model = await wait('editor',()=>editor.getModel(Uri.file(path)))
  const original = model.getValue()
  const id = tabs.openChartTab('BTCUSDT', { paneMode:'grid', gridLayout:'1x2', forceNew:true, focus:true })
  const host = await wait('grid',()=>chartHosts.get(id)?.cellCount()===2 && chartHosts.get(id))
  const charts = [0,1].map(i=>host.widgetAt(i).getChart())
  const bars = breakoutBars()
  for(const [i,chart] of charts.entries()) {
    chart.setData(bars.map(b=>({...b,volume:10+i})))
    chart.setVisibleRange(bars[40].time,bars[70].time)
  }
  const ctl = key=>document.querySelector('[data-mcp="'+key+'"]')
  const choose = async cell=>{
    host.activateCell(cell)
    await wait('active cell',()=>activeSource().cell===cell)
  }
  await choose(0)
  await new Promise(resolve=>setTimeout(resolve,800))
  const listeners = []
  for(const chart of charts) {
    for(const method of ['on','off']) {
      const original = chart[method].bind(chart)
      chart[method] = (event,fn,...args)=>{
        if(['symbolChange','timeframeChange','crosshairSync'].includes(event)){
          if(method==='on') listeners.push({chart,event,fn})
          else {
            const index = listeners.findIndex(l=>l.chart===chart && l.event===event && l.fn===fn)
            if(index>=0) listeners.splice(index,1)
          }
        }
        return original(event,fn,...args)
      }
    }
  }
  const layers = ()=>charts.map(c=>c.plugins.list().filter(p=>pluginKey(p).includes('task-notes-')).length)
  window.stability = {
    async pair(cell) {
      ws.openEditorFile(path)
      await wait('current file',()=>ws.state.activeEditorPath===path)
      ctl('open').click()
      ctl('pair').click()
      const code = await wait('profile',()=>ctl('grant')?.closest('dialog').querySelector('code').textContent)
      tabs.setActive(id)
      await choose(cell)
      return code.split(' ')[1]
    },
    async grant(cell) {
      for(const name of ['disk','write','annotate','execute']) {
        if(!ctl(name) || ctl(name).disabled) throw Error('missing or retained grant '+name)
        ctl(name).click()
        await wait('grant '+name,()=>ctl(name).disabled)
      }
      await choose(cell)
    },
    live:()=>({layers:layers(),listeners:listeners.length}),
    revoke:()=>ctl('revoke').click(),
    async closed() {
      await wait('connection release',()=>ctl('pair') && !ctl('revoke'))
      ctl('hide').click()
      if(model.isDisposed() || model.getValue()!==original || ws.state.pythonStatus!=='running')
        throw Error('original editor or Python service disturbed')
      return {layers:layers(),listeners:listeners.length,canvases:document.querySelectorAll('canvas').length}
    },
    async normal() {
      await choose(0)
      const before = JSON.stringify(charts[1].getVisibleTimeRange())
      charts[0].setVisibleRange(bars[4].time,bars[16].time)
      await wait('manual range',()=>charts[0].getVisibleTimeRange()?.to<bars[40].time)
      await choose(1)
      return before===JSON.stringify(charts[1].getVisibleTimeRange()) && !ctl('revoke') && !listeners.length
    }
  }
}

window.checkProviders = async () => {
  await wait('ready', () => ws.state.current && tabs.state.workspacePath)
  tabs.openSettingsTab()
  const pane = await wait('settings',()=>[...document.querySelectorAll('.nav-title')].find(x=>x.textContent==='模型与供应商'))
  pane.click()
  const input = (selector,text) => {
    const el = document.querySelector('.providers '+selector)
    if (el.type === 'password') {
      // Exercise the paste input path without touching the system clipboard.
      el.focus()
      el.setRangeText(text,0,el.value.length,'end')
      el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertFromPaste',data:null}))
    } else {
      el.value = text
      el.dispatchEvent(new Event('input',{bubbles:true}))
    }
  }
  const click = async title => (await wait(title,()=>button(title))).click()
  const state = () => window.api.models({op:'list'})
  await wait('form',()=>document.querySelector('.providers form'))
  // The first connection requires no custom name.
  input('input[maxlength="128"]','test-model')
  input('[type=password]','dummy-connection-only')
  await click('保存连接')
  await wait('saved provider visible',()=>document.querySelector('.providers .accounts strong')?.textContent === 'DeepSeek')
  await click('验证并获取模型')
  await wait('model list',()=>document.querySelector('.providers .account datalist option'))
  if (document.querySelector('.providers [type=password]').value) throw Error('key not cleared')
  await click('测试流式回答')
  await wait('answer',async()=>(await state()).connections[0]?.check?.answer)
  await click('测试工具往返')
  await wait('tool check',async()=>(await state()).connections[0]?.check?.tools)
  const select = document.querySelector('.providers > label:last-child select')
  select.selectedIndex = 1
  select.dispatchEvent(new Event('change',{bubbles:true}))
  const success = await wait('default',async()=>{const s=await state();return s.defaults.tools && s})
  if (JSON.stringify(success).includes('dummy-connection-only')) throw Error('credential exposure')
  input('[type=password]','rotated-connection-only')
  await click('更新密钥')
  await wait('cleared',async()=>!(await state()).defaults.tools)
  await click('停用连接')
  await click('启用连接')
  await click('＋ 添加供应商')
  const provider = await wait('provider chooser',()=>document.querySelector('.providers .add select'))
  provider.value = 'kimiCode'
  provider.dispatchEvent(new Event('change',{bubbles:true}))
  await wait('code origin',()=>document.querySelector('.providers').textContent.includes('https://api.kimi.com/coding/v1'))
  input('[type=password]','mock-code')
  await click('保存连接')
  const headers = () => [...document.querySelectorAll('.providers .account-header')]
  const open = i => headers()[i]?.getAttribute('aria-expanded') === 'true'
  const visible = () => [...document.querySelectorAll('.providers .details')].filter(el => el.getClientRects().length)
  await wait('second provider expanded',()=>headers().length === 2 && open(1) && !open(0))
  if (visible().length !== 1 || visible()[0].previousElementSibling !== headers()[1]) throw Error('detached controls')
  // Another caller in the same client completes verification while settings stay open.
  const code = (await state()).connections[1]
  await window.api.models({op:'probe',id:code.id,mode:'tools'})
  await wait('live result',()=>headers()[1].innerText.includes('工具已验证') &&
    visible()[0].querySelectorAll('.results span').length === 3 &&
    [...visible()[0].querySelectorAll('.results span')].every(s=>s.innerText.includes('已通过')))
  await wait('coding only', async()=>(await state()).connections[1]?.check?.tools)
  await wait('coding default',()=>document.querySelectorAll('.providers > label select')[1].options.length === 2)
  if ([...document.querySelectorAll('.providers > label select')].map(x=>x.options.length).join() !== '1,2,1')
    throw Error('Kimi Code role mismatch')
  await click('移除连接')
  input('.account:nth-child(2) [type=password]', 'discard-on-close')
  headers()[0].click()
  await wait('switch to first',()=>open(0) && !open(1) && visible()[0]?.previousElementSibling === headers()[0])
  if (visible()[0].querySelector('input[list]').value !== 'test-model' || button('确认从本机移除')) throw Error('shared row state')
  headers()[0].click()
  await wait('collapse all',()=>!visible().length && !open(0) && !open(1))
  if (!select.getClientRects().length) throw Error('defaults hidden on collapse')
  headers()[1].click()
  await wait('reopen second',()=>open(1))
  if (visible()[0].querySelector('[type=password]').value || button('确认从本机移除') ||
      !headers()[1].innerText.includes('工具已验证')) throw Error('stale key, removal or status')
  await click('移除连接')
  await click('确认从本机移除')
  await wait('only DeepSeek left',()=>headers().length === 1 && !visible().length && headers()[0].innerText.includes('DeepSeek'))
  headers()[0].click()
  await click('移除连接')
  await click('确认从本机移除')
  await wait('empty',async()=>!(await state()).connections.length)
  return 'Providers OK · mock streaming and tool round trip, rotate, disable, remove · secure=' + success.secure
}

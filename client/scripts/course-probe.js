import { createApp, h, ref, nextTick } from 'vue'
import { Chart } from '@tradecanvas/chart'
import '../src/renderer/src/styles/app.css'
import LearningPage from '../src/renderer/src/components/LearningPage.vue'
import LessonChart from '../src/renderer/src/components/LessonChart.vue'
import bars from '../../courses/candlestick-basics/data/down.json'
import other from '../../courses/candlestick-basics/data/up.json'
import { engineProbe, drawingProbe } from './drawing-probe'

const heapMiB = () => +(performance.memory.usedJSHeapSize / 1048576).toFixed(2)
const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))

window.probe = async () => {
  const native = await engineProbe()
  const charts = new Set()
  const { setData, destroy } = Chart.prototype
  Chart.prototype.setData = function (data) { charts.add(this); return setData.call(this, data) }
  Chart.prototype.destroy = function () { charts.delete(this); return destroy.call(this) }
  const count = ref(1)
  const makeArticle = () => createApp({ render: () => Array.from({ length: count.value }, (_, i) =>
    h('section', { key: i }, [
      h('p', '长文阅读。'.repeat(60)),
      h(LessonChart, { spec: { title: '模拟样本 ' + i, bars: i % 2 ? other : bars, timeframe: '1h' } })
    ])
  ) })
  const app = makeArticle()
  const metrics = { native, live: [], elapsedMs: [], heapMiB: [], readerHeapMiB: {} }
  async function measure(start) {
    await nextTick()
    await frames()
    metrics.elapsedMs.push(Math.round(performance.now() - start))
    metrics.heapMiB.push(heapMiB())
    metrics.live.push(charts.size)
  }
  const initial = performance.now()
  app.mount('#root')
  await measure(initial)
  const second = performance.now()
  count.value = 2
  await measure(second)
  const [a, b] = [...charts]
  const range = chart => JSON.stringify(chart.getVisibleTimeRange())
  const before = range(a), otherBefore = range(b)
  metrics.readable = a.getTimeZone() === 0 && [a,b].every((chart,i) =>
    chart.getData().length === bars.length && chart.getData().every((row,j) =>
      Object.entries((i ? other : bars)[j]).every(([key,value]) => row[key] === value)))
  a.setVisibleRange(bars[3].time, bars[7].time)
  metrics.independent = before !== range(a) && range(b) === otherBefore
  document.querySelector('figure button').click()
  metrics.ranges = [a.getVisibleTimeRange(), b.getVisibleTimeRange()]
  metrics.full = metrics.ranges.every(r => r.from === bars[0].time && r.to === bars.at(-1).time)
  metrics.reset = before === range(a) && range(b) === otherBefore
  const long = performance.now()
  count.value = 12
  await measure(long)
  const end = performance.now()
  app.unmount()
  await measure(end)
  const article = makeArticle()
  const start = performance.now()
  article.mount('#root')
  await frames()
  metrics.longMountMs = Math.round(performance.now() - start)
  if (charts.size !== 12 || [...charts].some(c => !c.getVisibleTimeRange())) throw Error('long article')
  article.unmount()
  metrics.practice = await drawingProbe(charts)
  try { metrics.reader = await verifyReader(charts, metrics) }
  catch (e) { throw new Error(e.stack + ' ' + [...document.querySelectorAll('button')].map(b => b.innerText).join('|')) }
  metrics.canvas = document.querySelectorAll('canvas').length
  return metrics
}

async function verifyReader(charts, metrics) {
  const root = document.querySelector('#root')
  root.style.cssText = 'width:390px;height:640px'
  const mount = courseId => {
    const app = createApp(LearningPage, { root: 'test', courseId, active: true })
    app.mount(root)
    return app
  }
  const button = text => [...root.querySelectorAll('button')].find(b => b.innerText.includes(text))
  async function until(name, check) {
    for (let i = 0; i < 150; i++) {
      await new Promise(resolve => setTimeout(resolve, 20))
      if (check()) return
    }
    throw Error(name + ' · charts=' + charts.size + ' · ' + root.innerText.slice(0, 150))
  }
  let app = mount()
  await until('list', () => root.querySelector('input'))
  button('预览本地教材').click()
  await until('preview', () => button('退出预览') && !button('标记本章完成'))
  button('退出预览').click()
  await until('catalogue', () => root.querySelector('input') && !root.querySelector('input').disabled)
  root.querySelector('input').click()
  await nextTick()
  button('添加到工作区').click()
  await until('add', () => button('打开教材'))
  app.unmount()
  const id = 'candlestick-basics'
  const opened = performance.now()
  app = mount(id)
  await until('first chapter', () => button('下一章') && root.querySelector('table'))
  await frames()
  metrics.firstChapterMs = Math.round(performance.now() - opened)
  metrics.readerHeapMiB.first = heapMiB()
  button('标记本章完成').click()
  button('下一章').click()
  await until('questions only', () => charts.size === 4 && button('上一章'))
  const reader = root.querySelector('.reading')
  const history = [...charts].find(c => c.getData().at(-1).time === Date.UTC(2018, 1, 2))
  await frames()
  metrics.readerHeapMiB.second = heapMiB()
  const initial = JSON.stringify(history.getVisibleTimeRange())
  if (history.getVisibleTimeRange().from !== Date.UTC(2018, 0, 23)) throw Error('initial range clipped ' + initial)
  const plot = reader.querySelector('.plot')
  plot.scrollIntoView({ block: 'center' })
  const rect = plot.getBoundingClientRect()
  const x = Math.round(rect.left + rect.width * 0.4), y = Math.round(rect.top + rect.height / 2)
  const mouse = (type, extra = {}) => window.api.mouse({ type, x, y, ...extra })
  const first = [...charts][0]
  const view = () => JSON.stringify(first.getVisibleTimeRange())
  const original = view(), position = reader.scrollTop
  const time = reader.querySelector('time')
  const initialTime = time.textContent
  await mouse('mouseMoved')
  await until('crosshair', () => time.textContent !== initialTime)
  // Small pixel deltas approximate a trackpad scroll, including its deceleration.
  for (const deltaY of [16, 16, 12, 8, 5, 3]) await mouse('mouseWheel', { deltaX: 0, deltaY })
  await until('scroll page', () => reader.scrollTop > position)
  await frames()
  if (view() !== original) throw Error('plain wheel zoomed chart')
  const scrolled = reader.scrollTop
  for (let i = 0; i < 5; i++) await mouse('mouseWheel', { modifiers: 2, deltaX: 0, deltaY: -120 })
  await until('ctrl wheel zoom', () => view() !== original)
  if (reader.scrollTop !== scrolled) throw Error('zoom moved page')
  const zoomed = view()
  await mouse('mousePressed', { button: 'left', buttons: 1, clickCount: 1 })
  for (const dx of [10, 40, 80, 120]) await mouse('mouseMoved', { x: x + dx, button: 'left', buttons: 1 })
  await mouse('mouseReleased', { x: x + 120, button: 'left', clickCount: 1 })
  await until('drag', () => view() !== zoomed)
  root.style.width = '414px'
  await until('resize', () => plot.clientWidth > rect.width)
  await frames()
  if (view() === original) throw Error('resize discarded zoom')
  const manual = view(), stamp = time.textContent
  const expand = reader.querySelector('figure .expand')
  const canvas = plot.querySelector('canvas')
  expand.click()
  await until('expanded', () => !!reader.querySelector('dialog:modal .plot'))
  await frames()
  if (reader.querySelector('dialog:modal canvas') !== canvas || !charts.has(first)) throw Error('replaced chart')
  expand.click()
  await until('inline', () => !reader.querySelector('dialog:modal'))
  await frames()
  if (view() !== manual || time.textContent !== stamp || document.activeElement !== expand)
    throw Error('chart restore ' + [manual, view(), stamp, time.textContent, document.activeElement.tagName])
  metrics.enlargement = true
  root.style.width = '390px'
  await frames()
  reader.querySelector('figure button').click()
  await until('restore', () => view() === original)
  if (reader.scrollWidth > reader.clientWidth) throw Error('horizontal overflow')
  history.setVisibleRange(history.getData()[4].time, history.getData()[7].time)
  if (initial === JSON.stringify(history.getVisibleTimeRange())) throw Error('view unchanged')
  root.querySelectorAll('article > figure button.reset')[2].click()
  if (initial !== JSON.stringify(history.getVisibleTimeRange())) throw Error('view reset failed ' + initial + ' => ' + JSON.stringify(history.getVisibleTimeRange()))
  const reveals = [...root.querySelectorAll('details')].filter(el => el.querySelector('figure'))
  reveals.at(-1).open = true
  await until('outcome', () => charts.size === 5)
  const reference = [...charts].at(-1)
  const points = reference.getSignalMarkers()
  if (points.length !== 2 || points.some(point =>
    !reference.getData().some(bar => bar.time === point.time && bar.low === point.price))) throw Error('marker location')
  reveals.at(-1).querySelector('.plot').scrollIntoView({ block: 'center' })
  await frames()
  const labels = reveals.at(-1).querySelectorAll('.markers li')
  if (labels.length !== points.length || points.some((p, i) =>
    !labels[i].textContent.includes(p.label))) throw Error('marker labels')
  await window.api.snapshot()
  root.querySelector('details pre').closest('details').open = true
  await until('source', () => button('提取到个人指标'))
  button('提取到个人指标').click()
  await nextTick()
  root.querySelector('form button[type=button]').click()
  button('回到历史练习').click()
  await nextTick()
  if (root.querySelector('form') || !reader.scrollTop) throw Error('cancel or anchor failed')
  app.unmount()
  await frames()
  metrics.readerHeapMiB.closed = heapMiB()
  app = mount(id)
  await until('resume', () => button('上一章') && root.querySelector('.reading')?.scrollTop > 0)
  const experiments = [
    ['让计算机寻找长下影线', 2], ['同一种外形，两种定义', 1], ['给形态补上趋势', 3, 1],
    ['吞没形态', 1], ['乌云盖顶与刺透形态', 1], ['十字线', 1],
    ['早晨之星与黄昏之星', 1, 1], ['我的形态工具箱', 1],
    ['前期高低点', 1], ['趋势与均线', 1], ['成交量', 1],
    ['条件组合', 1, 1], ['假突破与失效', 1, 1],
    ['检验一个问题', 1, 1], ['参数实验', 1], ['样本外复查', 1, 1],
    ['从指标到策略', 1, 1], ['第一次独立研究', 1, 1]
  ]
  for (const [title, count, reveals = 0] of experiments) {
    button('下一章').click()
    await until(title, () => root.querySelector('article h1')?.textContent === title && charts.size === count)
    for (const details of root.querySelectorAll('article details')) details.open = true
    await until('expanded ' + title, () => charts.size === count + reveals)
    await frames()
    const page = root.querySelector('.reading')
    if (!button('提取到个人指标') || !page.querySelector('table') || page.scrollWidth > page.clientWidth) {
      throw Error('chapter layout or example: ' + title)
    }
  }
  if (button('下一章')) throw Error('unverified chapter')
  app.unmount()
  app = mount()
  await until('saved', () => button('继续学习') && root.innerText.includes('1 / ' + (experiments.length + 2)))
  button('重置进度').click()
  await nextTick()
  button('确认重置').click()
  await until('reset', () => button('打开教材') && charts.size === 0)
  app.unmount()
  return true
}

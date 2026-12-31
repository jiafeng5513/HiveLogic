import { Chart, overlayScale } from '@tradecanvas/chart'
import { createApp, h } from 'vue'
import LessonChart from '../src/renderer/src/components/LessonChart.vue'
import sample from '../../courses/price-structure/data/line-two.json'

const bars = sample.map(b => ({ ...b, volume: 0 }))
const frames = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
function check(ok, message) { if (!ok) throw Error(message) }

// Baseline the public API independently of the reader. Native drawings share a clipboard.
export async function engineProbe() {
  const root = document.querySelector('#root')
  const host = document.createElement('div')
  host.style.height = '320px'
  root.append(host)
  const other = host.cloneNode()
  root.append(other)
  let scale
  const chart = new Chart(host, { maxBarSpacing: 64, plugins: [{ kind: 'overlay', plugin: {
    descriptor: { id: 'probe', name: 'probe' }, render(_, ctx) { scale = overlayScale(ctx) }
  } }] })
  const peer = new Chart(other, { timeZone: 0 })
  const events = []
  try {
    chart.setData(bars)
    peer.setData(bars)
    chart.fitContent()
    await frames()
    for (const name of ['drawingToolChange', 'drawingCreate', 'drawingUpdate', 'drawingRemove']) {
      chart.on(name, () => events.push(name))
    }
    chart.setDrawingMagnetMode('strong')
    chart.setDrawingTool('ray')
    for (const i of [2, 6]) {
      const x = host.getBoundingClientRect().left + scale.indexToX(i)
      const y = host.getBoundingClientRect().top + scale.priceToY(bars[i].low) + 1
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await window.api.mouse({ type, x, y, button: 'left', clickCount: 1, buttons: +(type === 'mousePressed') })
      }
    }
    await frames()
    const created = chart.getDrawings()
    check(created[0]?.anchors.every((p, i) => p.time === bars[2 + i * 4].time && p.price === 100 + i * 4), 'native B04')
    const undo = chart.undo() && !chart.getDrawings().length
    const redo = chart.redo()
    const id = chart.addDrawing({ type: 'horizontalLine', anchors: [{ time: bars[2].time, price: 100 }] })
    chart.selectDrawing(id)
    chart.copyDrawings()
    const sharedClipboard = peer.canPasteDrawings()
    chart.setDrawingLocked(id, true)
    const lockedSelectable = chart.selectDrawing(id)
    chart.setDrawings(created)
    check(chart.getDrawings().length === created.length, 'native roundtrip')
    return { events, anchors: created[0]?.anchors, undo, redo, sharedClipboard, lockedSelectable,
      magnet: chart.getDrawingMagnetMode(), tools: ['trendLine','ray','horizontalLine','parallelChannel',
        'rectangle','arrow','text','measure'].filter(t => chart.getDrawingToolDescriptor(t)) }
  } finally {
    chart.destroy(); peer.destroy()
    check(!root.querySelector('canvas'), 'native canvas leaked')
    root.replaceChildren()
  }
}

export async function drawingProbe(charts) {
  const root = document.querySelector('#root')
  root.style.cssText = 'width:420px'
  const app = createApp({ render: () => [0, 1].map(i => h(LessonChart, { key: i, practice: true,
    spec: { title: 'B04 · ' + i, bars, timeframe: '1h', markers: [{ time: bars[1].time, label: '题干' }] } })) })
  app.mount(root)
  await frames()
  const [chart, peer] = [...charts]
  let scale
  chart.plugins.register({ kind: 'overlay', plugin: { descriptor: { id: 'test', name: 'test' },
    render(_, ctx) { scale = overlayScale(ctx) } } })
  chart.requestRender()
  const [figure, second] = root.querySelectorAll('figure')
  const plot = figure.querySelector('.plot')
  const readout = () => figure.querySelector('.readout').textContent
  const count = () => +figure.querySelector('.drawing button').innerText.split('·')[1]
  async function button(label, parent = figure) {
    const el = [...parent.querySelectorAll('button')].find(b => b.innerText.startsWith(label) || b.getAttribute('aria-label') === label)
    check(el && !el.disabled, `button ${label}: ${parent.innerText}`)
    el.click()
    await frames()
  }
  function at(i, price = bars[i].low) {
    const r = plot.getBoundingClientRect()
    return { x: r.left + scale.indexToX(i), y: r.top + scale.priceToY(price) }
  }
  const mouse = (type, p, buttons = 0) => window.api.mouse({ type, ...p, button: 'left', buttons, clickCount: 1 })
  async function draw(a, b = a, blur = false) {
    await mouse('mouseMoved', a)
    await mouse('mousePressed', a, 1)
    if (b !== a) {
      await mouse('mouseMoved', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 1)
      await mouse('mouseMoved', b, 1)
    }
    if (blur) window.dispatchEvent(new Event('blur'))
    await mouse('mouseReleased', b)
    await frames()
  }
  async function key(key, code, modifiers = 0) {
    await window.api.key({ key, windowsVirtualKeyCode: code, modifiers })
    await frames()
  }
  await button('作图', second)
  await button('作图')
  window.scrollTo(0, 0)
  await frames()
  const rail = figure.querySelector('.drawing-rail')
  check(rail.getBoundingClientRect().right <= plot.getBoundingClientRect().left &&
    rail.querySelectorAll('svg').length >= 6, 'left icon toolbar')
  await button('吸附模式')
  await button('低')
  await button('吸附：低')
  await button('吸附：自由')
  check(rail.querySelector('[aria-label="吸附：低"]'), 'magnet did not restore low')
  await button('线条工具')
  await button('射线')
  check(rail.querySelector('button[aria-label="射线"][aria-pressed=true]') && !rail.querySelector('.choices'), 'group selection')
  await draw(at(2))
  await button('放大')
  await frames()
  await draw(at(6))
  const original = readout()
  check(count() === 1 && original.includes('02:00:00 UTC · 低 100') && original.includes('06:00:00 UTC · 低 104'),
    'B04 anchors ' + figure.innerText)
  await button('还原')
  await frames()
  check(original === readout(), 'resize changed anchors')
  const before = at(4, 102)
  const spacing = at(5).x - before.x
  // Emulated DPR can amplify wheel deltas. Stop before the ray leaves the plot.
  for (let i = 0; i < 3 && at(5).x - at(4).x < spacing * 1.3; i++) {
    await window.api.mouse({ type: 'mouseWheel', ...before, modifiers: 2, deltaX: 0, deltaY: -120 })
    await frames()
  }
  check(at(5).x - at(4).x > spacing, 'practice zoom')
  const zoomed = at(4, 102)
  const blank = at(4, 110)
  check(plot.contains(document.elementFromPoint(blank.x, blank.y)), 'pan start outside plot')
  await draw(blank, { ...blank, x: blank.x + 28 })
  // TradeCanvas keeps panning after a quick drag. Wait for the plotted bar
  // to settle before clicking it, rather than targeting a stale screen x.
  const samples = []
  for (let i = 0; i < 40; i++) {
    await frames()
    samples.push(at(4, 102).x)
    if (samples.length >= 3 && samples.at(-1) === samples.at(-3)) break
  }
  check(samples.at(-1) === samples.at(-3), 'pan did not settle')
  check(Math.abs(at(4, 102).x - zoomed.x) > 2, 'practice pan')
  await draw(at(4, 102))
  check(readout() === original, 'lost ray after zoom and pan: ' + figure.innerText)
  await button('恢复视图')
  await frames()
  check(Math.abs(before.x - at(4, 102).x) <= 2, 'reset placement')
  await draw(at(6), at(7))
  check(readout().includes('低 106'), 'handle move: ' + readout())
  await key('z', 90, 2)
  check(count() === 1, 'one drag one undo')
  await draw(at(4, 102))
  check(readout() === original, 'undo failed ' + readout())
  await draw(at(4, 102), at(4, 105), true)
  check(readout() === original, 'blur committed drag')
  await draw(at(4, 102), at(4, 105))
  check(readout() !== original, 'translation missing')
  await button('撤销')
  await button('重做')
  await button('隐藏我的标注')
  await button('恢复视图')
  await button('显示我的标注')
  await button('撤销')
  await draw(at(4, 102))
  check(readout() === original, 'visibility or reset changed history')
  await key('Delete', 46)
  check(!count(), 'delete')
  await button('撤销')
  await button('放大')
  await button('线条工具')
  await key('Escape', 27)
  check(!rail.querySelector('.choices') && document.querySelector('dialog:modal'), 'menu Escape closed modal')
  await button('线条工具')
  await button('线段')
  await draw(at(1))
  await key('Escape', 27)
  check(count() === 1 && document.querySelector('dialog:modal'), 'Esc must cancel gesture first')
  await button('还原')
  await frames()
  for (const name of ['线段', '平行通道', '矩形', '箭头', '水平线', '测量']) {
    if (['平行通道', '水平线'].includes(name)) await button('线条工具')
    if (name === '箭头') await button('形状工具')
    await button(name)
    if (name === '水平线') await draw(at(2))
    else await draw(at(6), at(2))
    if (name === '平行通道') await draw(at(1, 108))
  }
  check(count() === 7 && readout().includes('4 根 · 价差 -4 · -3.85%'), 'measurement ' + figure.innerText)
  await button('文字')
  await draw(at(5))
  const input = figure.querySelector('input')
  for (const value of ['<b>unsafe</b>', '观察']) {
    input.value = value
    input.dispatchEvent(new Event('input'))
    await button('确认')
  }
  check(count() === 8, 'text')
  await button('改字')
  const editor = figure.querySelector('input')
  check(editor.value === '观察', 'selected text')
  editor.value = '复查'
  editor.dispatchEvent(new Event('input'))
  await button('确认')
  await button('撤销')
  await button('重做')
  await button('清除本图')
  check(figure.innerText.includes('8 个个人标注'), 'confirm count')
  await button('确认清除')
  check(!count() && chart.getSignalMarkers().length === 1, 'cleared author marker')
  await button('撤销')
  check(count() === 8, 'clear undo')
  second.querySelector('.drawing button').focus()
  await key('v', 86, 2)
  await key('Delete', 46)
  await key('z', 90, 2)
  check(!peer.getDrawings().length && count() === 8 && second.innerText.includes('作图 · 0'), 'peer mutation')
  app.unmount()
  await frames()
  check(!charts.size, 'practice chart leaked')
  root.style.cssText = ''
  return { original, tools: 8, devicePixelRatio }
}

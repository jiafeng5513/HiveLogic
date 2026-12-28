import { createApp, h, ref, nextTick } from 'vue'
import { Chart } from '@tradecanvas/chart'
import LessonChart from '../src/renderer/src/components/LessonChart.vue'
import bars from '../../courses/candlestick-basics/data/down.json'
import other from '../../courses/candlestick-basics/data/up.json'

window.probe = async () => {
  const charts = new Set()
  const { setData, destroy } = Chart.prototype
  Chart.prototype.setData = function (data) { charts.add(this); return setData.call(this, data) }
  Chart.prototype.destroy = function () { charts.delete(this); return destroy.call(this) }
  const count = ref(1)
  const app = createApp({ render: () => Array.from({ length: count.value }, (_, i) =>
    h('section', { key: i }, [
      h('p', '长文阅读。'.repeat(60)),
      h(LessonChart, { spec: { title: '模拟样本 ' + i, bars: i % 2 ? other : bars, timeframe: '1h' } })
    ])
  ) })
  const metrics = { live: [], elapsedMs: [], heapMiB: [] }
  async function measure(start) {
    await nextTick()
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    metrics.elapsedMs.push(Math.round(performance.now() - start))
    metrics.heapMiB.push(Math.round(performance.memory.usedJSHeapSize / 1048576))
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
  metrics.canvas = document.querySelectorAll('canvas').length
  return metrics
}

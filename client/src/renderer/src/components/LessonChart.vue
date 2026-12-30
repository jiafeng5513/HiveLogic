<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, shallowRef } from 'vue'
import { Chart } from '@tradecanvas/chart'
import type { LessonChart } from '../../../shared/courses'

const props = defineProps<{ spec: LessonChart }>()
const host = ref<HTMLDivElement>()
const selected = shallowRef(props.spec.bars[props.spec.bars.length - 1])
const failure = ref('')
let chart: Chart | undefined
let observer: ResizeObserver | undefined

// Measuring price labels and adding a scrollbar can narrow the plot after
// setData. Refit only while the reader is still using the author's range.
let following = true
let frame = 0
function takeControl() {
  following = false
  cancelAnimationFrame(frame)
}
function applyRange() {
  const view = props.spec.view
  if (view) chart?.setVisibleRange(view.start, view.end)
  else chart?.fitContent()
}
function afterLayout() {
  if (!following) return
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    if (following && chart && host.value?.clientWidth) applyRange()
  })
}

function reset() {
  selected.value = props.spec.bars[props.spec.bars.length - 1]
  following = true
  chart?.setAutoScale(true)
  applyRange()
  afterLayout()
}

function release() {
  takeControl()
  observer?.disconnect()
  chart?.destroy()
  chart = undefined
}

onMounted(() => {
  const el = host.value!
  observer = new ResizeObserver(() => {
    if (!el.clientWidth || !el.clientHeight) return
    if (chart) {
      chart.resize()
      afterLayout()
      return
    }
    try {
      chart = new Chart(el, {
        theme: 'dark', timeZone: 0, pageScroll: true, pauseWhenHidden: true,
        a11y: { labels: {
          role: '行情图', typeName: () => 'K 线',
          summary: props.spec.title + '，最新收盘价 {close}。', empty: '暂无行情。',
          view: '共 {count} 根，从 {from} 到 {to}，最高 {high}，最低 {low}。',
          bar: '{time}，开盘 {open}，最高 {high}，最低 {low}，收盘 {close}，成交量 {volume}。',
          keys: '方向键平移或缩放，Home 和 End 跳到开头或末尾，逗号和句号逐根读数。'
        } },
        maxBarSpacing: 64, rightMargin: 2,
        features: { legend: false, trading: false, drawings: false, priceAxisAddButton: false }
      })
      // TradeCanvas 3.6 exposes accessibility labels but hardcodes the floating tooltip.
      // Restrict translation to its static, aria-hidden label nodes in this lesson.
      const labels = new Map([['O', '开盘'], ['H', '最高'], ['L', '最低'], ['C', '收盘'], ['VOL', '成交量']])
      for (const node of el.querySelectorAll('[aria-hidden="true"] div')) {
        const label = labels.get(node.textContent ?? '')
        if (!node.childElementCount && label) node.textContent = label
      }
      chart.on('resize', afterLayout)
      chart.setData(props.spec.bars.map(bar => ({ ...bar })))
      for (const marker of props.spec.markers ?? []) {
        const bar = props.spec.bars.find(b => b.time === marker.time)!
        chart.setSignalMarkerStyle({ showConfidence: false, showLabel: false })
        chart.addSignalMarker({ time: bar.time, price: bar.low, direction: 'neutral',
          confidence: 1, source: 'lesson', label: marker.label, color: '#f0b85a' })
      }
      chart.on('crosshairMove', ({ payload }) => {
        if (payload.bar) selected.value = payload.bar
      })
      reset()
    } catch (error) {
      failure.value = String(error)
      release()
    }
  })
  observer.observe(el)
})
onBeforeUnmount(release)
</script>

<template>
  <figure>
    <figcaption><strong>{{ spec.title }}</strong><span>{{ spec.history ? '历史 · ' + spec.history.symbol : '模拟' }} · {{ spec.timeframe }}</span>
      <button type="button" @click="reset">恢复视图</button>
    </figcaption>
    <p v-if="failure" role="alert">{{ failure }}</p>
    <template v-else>
      <div class="ohlc">
        <time>{{ new Date(selected.time).toISOString().slice(0, 16).replace('T', ' ') }} UTC</time>
        <span>开 {{ selected.open }}</span><span>高 {{ selected.high }}</span>
        <span>低 {{ selected.low }}</span><span>收 {{ selected.close }}</span>
      </div>
      <div ref="host" class="plot" :aria-label="spec.title"
        @pointerdown.capture="takeControl" @wheel.ctrl.capture.passive="takeControl" @keydown.capture="takeControl" />
      <ul v-if="spec.markers?.length" class="markers" aria-label="图中标记">
        <li v-for="(point, i) in spec.markers" :key="i">
          {{ point.label }} · {{ new Date(point.time).toISOString().slice(0, 16).replace('T', ' ') }} UTC
        </li>
      </ul>
      <footer v-if="spec.history">
        {{ spec.history.market }} · {{ spec.history.provider }} · {{ spec.history.license }}<br>
        {{ new Date(spec.bars[0].time).toISOString().slice(0, 10) }} 至
        {{ new Date(spec.bars[spec.bars.length - 1].time).toISOString().slice(0, 10) }} UTC
        <details><summary>数据出处</summary>{{ spec.history.url }}</details>
      </footer>
      <footer>移动鼠标读数 · 拖动平移 · Ctrl + 滚轮缩放 · 滚轮翻页</footer>
    </template>
  </figure>
</template>

<style scoped>
figure { margin: 20px 0; border: 1px solid var(--border-soft); border-radius: 10px; overflow: hidden; background: var(--bg-panel) }
figcaption, .ohlc { display: flex; align-items: center; gap: 5px 12px; flex-wrap: wrap; padding: 10px 14px; font-size: 12px }
figcaption strong { font-size: 14px; color: var(--text-strong) }
figcaption span { color: #e3b96d }
button { margin-left: auto; background: none; color: var(--accent); border: 0; cursor: pointer }
.ohlc { font-variant-numeric: tabular-nums; padding-top: 0 }
.plot { position: relative; height: clamp(210px, 32vh, 330px); background: #15171b }
.markers { margin: 0; padding: 8px 14px 0; font-size: 12px; list-style: none }
.markers li::before { content: '●'; color: #f0b85a; margin-right: 6px }
footer, time { font-size: 12px; color: var(--text-muted) }
footer { padding: 7px 14px }
</style>

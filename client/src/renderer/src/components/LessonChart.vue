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

function reset() {
  selected.value = props.spec.bars[props.spec.bars.length - 1]
  chart?.setAutoScale(true)
  chart?.fitContent()
}

function release() {
  observer?.disconnect()
  chart?.destroy()
  chart = undefined
}

onMounted(() => {
  const el = host.value!
  observer = new ResizeObserver(() => {
    if (!el.clientWidth || !el.clientHeight) return
    if (chart) {
      // A scrollbar or a Dock resize changes available width. Keep the whole
      // example visible, but respect a reader who has zoomed into a subset.
      const range = chart.getVisibleTimeRange()
      const bars = props.spec.bars
      const full = range && range.from <= bars[0].time && range.to >= bars[bars.length - 1].time
      chart.resize()
      if (full) chart.fitContent()
      return
    }
    try {
      chart = new Chart(el, {
        theme: 'dark', timeZone: 0, pageScroll: true, pauseWhenHidden: true,
        maxBarSpacing: 64, rightMargin: 2,
        features: { trading: false, drawings: false, priceAxisAddButton: false }
      })
      chart.setData(props.spec.bars.map(bar => ({ ...bar })))
      const marker = props.spec.marker
      if (marker) {
        const bar = props.spec.bars.find(b => b.time === marker.time)!
        chart.setSignalMarkerStyle({ showConfidence: false, showLabel: true })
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
    <figcaption><strong>{{ spec.title }}</strong><span>模拟 · {{ spec.timeframe }}</span>
      <button type="button" @click="reset">恢复视图</button>
    </figcaption>
    <p v-if="failure" role="alert">{{ failure }}</p>
    <template v-else>
      <div class="ohlc">
        <time>{{ new Date(selected.time).toISOString().slice(0, 16).replace('T', ' ') }} UTC</time>
        <span>开 {{ selected.open }}</span><span>高 {{ selected.high }}</span>
        <span>低 {{ selected.low }}</span><span>收 {{ selected.close }}</span>
      </div>
      <div ref="host" class="plot" :aria-label="spec.title" />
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
footer, time { font-size: 12px; color: var(--text-muted) }
footer { padding: 7px 14px }
</style>

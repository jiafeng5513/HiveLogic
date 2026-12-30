<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import { Chart } from '@tradecanvas/chart'
import type { LessonChart } from '../../../shared/courses'
import { useLessonDrawings } from '../learning/useLessonDrawings'
import LessonDrawingTools from './LessonDrawingTools.vue'
import type { ExerciseLocation } from '../learning/exerciseSession'
import type { Drawing } from '../../../shared/lessonDrawings'
import ExerciseControls from './ExerciseControls.vue'

const props = defineProps<{ spec: LessonChart; active?: boolean; practice?: boolean; location?: ExerciseLocation; inherited?: Drawing[] }>()
const modalId = 'lesson-plot-' + useId()
const modal = ref<HTMLDialogElement>()
const figure = ref<HTMLElement>()
const expandButton = ref<HTMLButtonElement>()
const expanded = ref(false)
const placeholderHeight = ref(0)
const prompt = ref('')
// A resize can move a different candle under a stationary pointer.
let holdReadout = false
function pointerMoved(event: PointerEvent) {
  if (event.movementX || event.movementY) holdReadout = false
}

async function enlarge() {
  const el = figure.value
  if (!el || !modal.value || expanded.value) return
  const block = el.closest('details.answer, .stage-chart') ?? el
  const previous = (block === el ? modal.value : block).previousElementSibling
  prompt.value = previous?.matches('div') ? previous.lastElementChild?.textContent?.trim() ?? '' : ''
  // Capture the interval actually visible after any previous inline resize.
  // The chart's resize observer can run before our next layout callback.
  if (!following && chart) manualRange = chart.getVisibleTimeRange()
  placeholderHeight.value = el.getBoundingClientRect().height
  holdReadout = true
  expanded.value = true
  await nextTick()
  if (!expanded.value || !modal.value) return
  modal.value.showModal()
  expandButton.value?.focus({ preventScroll: true })
}

async function restore() {
  if (!expanded.value) return
  holdReadout = true
  modal.value?.close()
  expanded.value = false
  await nextTick()
  if (props.active !== false) expandButton.value?.focus({ preventScroll: true })
}

watch(() => props.active, active => {
  if (!active) { drawing?.cancel(); void restore() }
})
const host = ref<HTMLDivElement>()
const selected = shallowRef(props.spec.bars[props.spec.bars.length - 1])
const failure = ref(selected.value ? '' : '本图暂无行情')
let chart: Chart | undefined
const drawing = props.practice ? useLessonDrawings(props.spec.bars, () => chart?.requestRender(), bar => {
  selected.value = bar
}, props.location, props.spec.exercise?.tools, props.inherited) : undefined
defineExpose({ reveal: drawing?.reveal, attempt: drawing?.first, revealing: drawing?.revealing })
function drawingKey(event: KeyboardEvent) {
  // The open tool picker handles Escape before the sketch or the dialog.
  if (event.target instanceof Element && event.target.closest('.choices')) return
  drawing?.key(event)
}
let observer: ResizeObserver | undefined

// Measuring price labels and adding a scrollbar can narrow the plot after
// setData. Refit only while the reader is still using the author's range.
let following = true
let frame = 0
let manualRange: ReturnType<Chart['getVisibleTimeRange']> = null
function takeControl() {
  holdReadout = false
  manualRange = null
  following = false
  cancelAnimationFrame(frame)
}
function applyRange() {
  const view = props.spec.view
  if (view) chart?.setVisibleRange(view.start, view.end)
  else chart?.fitContent()
}
function afterLayout() {
  if (!following && !manualRange) return
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    if (!chart || !host.value?.clientWidth) return
    if (following) applyRange()
    else if (manualRange && manualRange.to > manualRange.from) {
      chart.setVisibleRange(manualRange.from, manualRange.to)
    }
  })
}

function reset() {
  selected.value = props.spec.bars[props.spec.bars.length - 1]
  manualRange = null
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
  if (!host.value) return
  const el = host.value
  drawing?.attach(el)
  observer = new ResizeObserver(() => {
    if (!el.clientWidth || !el.clientHeight) return
    if (chart) {
      // Keep the original interval through successive resizes, even if a wide
      // window hits the maximum candle spacing. New gestures invalidate it.
      if (!following) manualRange ??= chart.getVisibleTimeRange()
      chart.resize()
      if (manualRange && manualRange.to > manualRange.from) {
        chart.setVisibleRange(manualRange.from, manualRange.to)
      }
      afterLayout()
      return
    }
    try {
      chart = new Chart(el, {
        plugins: drawing ? [drawing.plugin] : [],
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
        if (!holdReadout && payload.bar) selected.value = payload.bar
      })
      reset()
    } catch (error) {
      failure.value = String(error)
      release()
    }
  })
  observer.observe(el)
})
onBeforeUnmount(() => {
  modal.value?.close()
  release()
})
</script>

<template>
  <dialog ref="modal" :id="modalId" :aria-label="spec.title" @cancel.prevent="restore">
    <p v-if="expanded && prompt" class="context">{{ prompt }}</p>
  </dialog>
  <div v-if="expanded" aria-hidden="true" class="placeholder" :style="{ height: placeholderHeight + 'px' }" />
  <Teleport defer :to="'#' + modalId" :disabled="!expanded">
  <figure ref="figure" @keydown.capture="drawingKey">
    <figcaption><strong>{{ spec.title }}</strong><span>{{ spec.history ? '历史 · ' + spec.history.symbol : '模拟' }} · {{ spec.timeframe }}</span>
      <button class="reset" type="button" @click="reset">恢复视图</button>
      <button ref="expandButton" type="button" class="expand" :aria-controls="modalId" :aria-expanded="expanded"
        @click="expanded ? restore() : enlarge()">{{ expanded ? '还原' : '放大' }}</button>
    </figcaption>
    <p v-if="failure" role="alert">{{ failure }}</p>
    <template v-else>
      <p v-if="spec.exerciseError" role="alert">练习已停用 · {{ spec.exerciseError }}</p>
      <div class="ohlc">
        <time>{{ new Date(selected.time).toISOString().slice(0, 16).replace('T', ' ') }} UTC</time>
        <span>开 {{ selected.open }}</span><span>高 {{ selected.high }}</span>
        <span>低 {{ selected.low }}</span><span>收 {{ selected.close }}</span>
      </div>
      <ExerciseControls v-if="drawing && location && (spec.exercise?.reference || spec.exercise?.next)" :drawing="drawing" :spec="spec" />
      <div class="chart-area">
        <LessonDrawingTools v-if="drawing" :drawing="drawing" :active="active" :expanded="expanded" />
        <div ref="host" class="plot" :aria-label="spec.title" :tabindex="drawing ? -1 : undefined"
          @pointermove.capture="pointerMoved" @pointerdown="takeControl" @wheel.ctrl.capture.passive="takeControl"
          @keydown.capture="!['Escape', 'Tab'].includes($event.key) && takeControl()" />
      </div>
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
  </Teleport>
</template>

<style scoped>
.placeholder { margin:20px 0 }
dialog { width:calc(100vw - 48px); height:calc(100vh - 64px); max-width:none; max-height:none;
  box-sizing:border-box; margin:auto; padding:0; border:1px solid var(--border-soft); border-radius:12px;
  background:var(--bg-panel); color:var(--text-strong); overflow:auto; font-size:14px }
dialog::backdrop { background:rgb(0 0 0 / 68%) }
dialog[open] { display:flex; flex-direction:column }
.context { order:-1; margin:12px 16px 0; max-height:16vh; overflow:auto; line-height:1.6; flex-shrink:0 }
dialog figure { display:flex; flex-direction:column; margin:0; border:0; flex:1; min-height:min-content }
dialog .chart-area { flex:1 }
dialog .plot { min-height:210px; height:auto }
dialog .markers, dialog footer { flex-shrink:0 }
button.expand { margin-left:0; border:1px solid var(--border-soft); border-radius:6px; padding:5px 10px }
figure { margin: 20px 0; border: 1px solid var(--border-soft); border-radius: 10px; overflow: hidden; background: var(--bg-panel) }
figcaption, .ohlc { display: flex; align-items: center; gap: 5px 12px; flex-wrap: wrap; padding: 10px 14px; font-size: 12px }
figcaption strong { font-size: 14px; color: var(--text-strong) }
figcaption span { color: #e3b96d }
button { margin-left: auto; background: none; color: var(--accent); border: 0; cursor: pointer }
.ohlc { font-variant-numeric: tabular-nums; padding-top: 0 }
.chart-area { display:grid; grid-template-columns:auto minmax(0,1fr); grid-template-rows:auto 1fr }
.plot { grid-area:2/2; min-width:0; position:relative; height:clamp(210px, 32vh, 330px); background:#15171b }
.markers { margin: 0; padding: 8px 14px 0; font-size: 12px; list-style: none }
.markers li::before { content: '●'; color: #f0b85a; margin-right: 6px }
footer, time { font-size: 12px; color: var(--text-muted) }
footer { padding: 7px 14px }
</style>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, toRefs, watch } from 'vue'
import { prepareStudy } from '../stores/editorDocuments'
import StudyOverview from './StudyOverview.vue'
import { studyLines } from './studyLines'
import { studyLocation } from './studyLocation'
import { hitFillSideArrow, studyFillMarkers, type StudyFillMark } from './studyFillMarkers'
import { pluginKey, type Chart } from '@tradecanvas/chart'
import StudyRunInfo from './StudyRunInfo.vue'
import { useDecisionReview } from './useDecisionReview'
import { STUDY_PAGE_SIZE } from '@shared/ipc'
import type { StudyFill, StudySizing, StudyTable, StudyPage, StudyProgress, StudyReport, StudyRequest, StrategyDescription } from '@shared/ipc'
import { chartHosts } from '../stores/chartHosts'
import { activeConfig, activeSource, sourceKey, type StudySource, type StudyInputs } from '../stores/study'
import { leftDockStore } from '../stores/leftDock'
import { layoutStore } from '../stores/layout'
import { workspaceStore } from '../stores/workspace'
import { normalizeBarTime } from '../python/seriesCache'

const props = defineProps<{ active: boolean; source: StudySource; strategy: string; frozen: boolean; revision: number; configureOnly?: boolean; initial?: StudyInputs }>()
const emit = defineEmits<{ revealChart: []; ready: [boolean]; inputs: [StudyInputs] }>()
const runningId = ref('')
const resultId = ref('')
const busy = computed(() => !!runningId.value)
const status = ref('准备中')
const progress = shallowRef<StudyProgress>()
const previous = computed(() => !!report.value && status.value !== '已完成')
const error = ref('')
const traceback = ref('')
function showFailure(message: string) {
  const detail = message.replace(/^Error invoking remote method '[^']+': Error: /, '').trim()
  const lines = detail.split(/\r?\n/)
  const cause = lines.at(-1) ?? detail
  const missing = /^ModuleNotFoundError: No module named '([^']+)'/.exec(cause)
  const summary = missing ? '找不到 Python 模块 ' + missing[1] + '，请检查工作区文件或解释器依赖。' : cause
  error.value = props.strategy + ' · ' + summary
  traceback.value = lines.length > 1 || missing ? detail : ''
}
const unmatchedInputs = ref<string[]>([])
const schema = shallowRef<StrategyDescription>()
let runRevision = props.revision
const draft = reactive<StudyInputs>({
  local: false, count: 720, offset: 0, mode: 'full', amount: 500, percent: 50,
  initialCash: 1001, feePercent: 0.1, slipPercent: 0,
  ...props.initial, values: { ...props.initial?.values }
})
const { values, local, count, offset, mode, amount, percent } = toRefs(draft)
function openConfig() {
  layoutStore.ensureLeftOpen()
  leftDockStore.openBuiltin('backtest')
}
const warmup = computed(() => {
  const rule = schema.value?.warmup ?? 0
  return typeof rule === 'string' ? Number(values.value[rule]) : rule
})
function sizingRequest(): StudyRequest['sizing'] {
  if (mode.value === 'full') return {}
  if (mode.value === 'amount') {
    if (!Number.isFinite(amount.value) || amount.value <= 0) throw new Error('固定金额必须大于 0')
    return { amount: amount.value }
  }
  if (!Number.isFinite(percent.value) || percent.value <= 0 || percent.value > 100)
    throw new Error('资金比例须大于 0 且不超过 100%')
  return { percent: percent.value / 100 }
}
const startTime = computed(() => {
  const s = snapshot.value
  return s ? s.history?.start ?? s.bars[s.warmup].time : 0
})
const view = ref<'overview' | 'info' | StudyTable>('overview')
const showFills = ref(true)
const showLines = ref(true)
const zone = ref<string | number | null>(null)
const zoneLabel = computed(() => {
  const z = zone.value
  if (typeof z !== 'number') return z ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const minutes = Math.abs(z) % 60
  return 'UTC' + (z < 0 ? '−' : '+') + Math.floor(Math.abs(z) / 60)
    + (minutes ? ':' + String(minutes).padStart(2, '0') : '')
})
const clock = computed(() => new Intl.DateTimeFormat('sv-SE', {
  timeZone: typeof zone.value === 'number' ? 'UTC' : zone.value ?? undefined,
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
}))
const report = shallowRef<StudyReport>()
const snapshot = shallowRef<StudyRequest>()
const pageIndex = ref(0)
const pageSize = STUDY_PAGE_SIZE
const page = shallowRef<StudyPage>()
const pageError = ref('')
const reviewing = computed(() => view.value === 'decisions' && props.active)
const review = useDecisionReview(report, reviewing, pageIndex, page)
const { chart: target, table: decisionTable, filters, comparisons, outcomeFilter, selected, locked, excluded } = review
const overviewTime = ref<number>()
watch([view, report], () => { overviewTime.value = undefined })
watch([target, overviewTime, zone], ([chart, time], _, cleanup) => {
  if (!chart || time === undefined) return
  const label = '回测 · ' + stamp(time)
  const plugin = studyLocation(time, label)
  chart.plugins.register(plugin)
  chart.requestRender()
  cleanup(() => {
    try {
      chart.plugins.unregister(pluginKey(plugin))
      chart.requestRender()
    } catch { /* closed chart */ }
  })
})
const totalRows = computed(() => ({
  overview: 0, info: 0, trades: report.value?.tradeCount, fills: report.value?.fillCount,
  decisions: review.matches.value.length
})[view.value])
const outcome = {
  insufficient_cash: '拒绝 · 资金不足', idle: '—', filled: '已成交', already_long: '拒绝 · 已有持仓',
  flat: '拒绝 · 空仓', no_next_open: '无下一根开盘'
}
const pages = computed(() => Math.ceil((totalRows.value ?? 0) / pageSize))
watch([view, resultId], () => {
  pageIndex.value = 0
  review.follow()
}, { flush: 'sync' })
watch([view, resultId, pageIndex, review.matches], async ([table, id, index], _, cleanup) => {
  let active = true
  cleanup(() => { active = false })
  page.value = undefined
  pageError.value = ''
  if (!id || table === 'overview' || table === 'info' || !totalRows.value) return
  try {
    const rows = table === 'decisions'
      ? await review.readPage(id, index)
      : await window.api.studyPage(id, table, index)
    if (active) page.value = rows
  } catch (e) {
    if (active) pageError.value = String(e)
  }
})
const focusedTime = ref<number>()
const locationHint = ref('')
// Match actual fills, never the decision candle or the nearest visible bar.
const tradeByTime = computed(() => {
  const index = new Map<number, number>()
  // Long-only, one entry and one exit per completed trade. No detail page needed.
  const data = report.value
  if (data) data.markers.slice(0, data.tradeCount * 2).forEach((fill, i) => {
    index.set(fill.time, Math.floor(i / 2) + 1)
  })
  return index
})
const focusedTrade = computed(() => focusedTime.value === undefined
  ? undefined : tradeByTime.value.get(focusedTime.value))
// A trade fills at the next open. Highlight the line on the originating decision.
const lineTime = computed(() => focusedTime.value === undefined
  ? (view.value === 'decisions' ? selected.value : overviewTime.value)
  : report.value?.markers.find(m => m.time === focusedTime.value)?.signalTime)
const lineIndex = computed(() => report.value?.decisionIndex.findIndex(d => d.time === lineTime.value) ?? -1)
watch([target, report, showLines, () => props.active, lineTime], ([chart, result, visible, active, time], _, cleanup) => {
  if (!chart || !active || !visible || !result?.lines?.length) return
  const plugin = studyLines(result, resultId.value, time)
  chart.plugins.register(plugin)
  chart.requestRender()
  cleanup(() => {
    try {
      chart.plugins.unregister(pluginKey(plugin))
      chart.requestRender()
    } catch { /* closed chart */ }
  })
})

let fillPlugin: ReturnType<typeof studyFillMarkers> | undefined
let snappingFill = false

const stale = ref(false)
let monitor: number | undefined

const stamp = (ms: number) => clock.value.format(ms + (typeof zone.value === 'number' ? zone.value * 60000 : 0))
const number = (v: number | string) => Number(v).toLocaleString('en-US', { maximumSignificantDigits: 9 })

function sizeLabel(size: StudySizing) {
  if (size.kind === 'full') return '全仓'
  if (size.kind === 'percent') return '可用资金 ' + number(Number(size.value) * 100) + '%'
  return (size.kind === 'quantity' ? '数量 ' : '含费金额 ') + number(size.value!)
}
function application(size: StudySizing) {
  return (size.source === 'strategy' ? '策略指定 · ' : '默认 · ') + sizeLabel(size)
}

function capture(prior?: StudyRequest) {
  const tab = activeSource()
  if (!props.active || !tab || sourceKey(tab) !== sourceKey(props.source))
    throw new Error('请先返回来源图格')
  const host = chartHosts.get(tab.tabId)
  const chart = host?.getActiveChart?.() ?? host?.getActiveWidget?.()?.getChart()
  if (!chart) throw new Error('等待图表加载后再运行')
  const { symbol, timeframe } = tab
  if (tab.product !== 'spot' || !['15m','1h'].includes(timeframe))
    throw new Error('请选择现货 15m 或 1h 图表')
  const asOfMs = Date.now()
  const interval = timeframe === '1h' ? 3600000 : 900000
  let history: StudyRequest['history']
  if (prior?.history) history = prior.history
  else if (!prior && local.value) {
    if (tab.exchange !== 'okx') throw new Error('本地历史目前支持 OKX 现货，请切换到 OKX 或选择图表行情')
    if (!Number.isInteger(count.value) || count.value < 1 || count.value > 1000 ||
        !Number.isSafeInteger(offset.value) || offset.value < 0) throw new Error('统计根数应为 1–1000，向前偏移应为非负整数')
    const end = (Math.floor(asOfMs / interval) - offset.value) * interval
    history = { start: end - count.value * interval, end }
  }
  const bars = history ? [] : chart.getData().slice(-301)
    .map(b => ({ time: normalizeBarTime(b.time), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }))
    .filter(b => b.time + interval <= asOfMs).slice(-300)
  if (!prior) {
    if (!Number.isFinite(draft.initialCash) || draft.initialCash <= 0) throw new Error('初始资金必须大于 0')
    if ([draft.feePercent, draft.slipPercent].some(n => !Number.isFinite(n) || n < 0 || n >= 100))
      throw new Error('单边费率和滑点须大于等于 0 且小于 100%')
  }
  const request: StudyRequest = {
    initialCash: prior?.initialCash ?? draft.initialCash,
    feeRate: prior?.feeRate ?? draft.feePercent / 100,
    slippage: prior?.slippage ?? draft.slipPercent / 100,
    workspace: workspaceStore.workspacePath.value, symbol, exchange: tab.exchange,
    product: tab.product, timeframe, asOfMs, bars, history,
    sizing: prior ? prior.sizing : sizingRequest(),
    strategy: props.strategy, inputs: { ...values.value }, warmup: warmup.value
  }
  return { chart, request }
}

function clearMarkers() {
  if (!fillPlugin) return
  try {
    target.value?.plugins.unregister(pluginKey(fillPlugin))
    target.value?.plugins.unregister(pluginKey(fillPlugin.axis))
    target.value?.requestRender()
  } catch { /* closed chart */ }
  fillPlugin = undefined
}
function showMarks(marks: StudyFillMark[]) {
  if (!target.value || !marks.length) return
  fillPlugin = studyFillMarkers(marks)
  target.value.plugins.register(fillPlugin)
  target.value.plugins.register(fillPlugin.axis)
  target.value.requestRender()
}
function drawMarkers() {
  clearMarkers()
  const src = activeSource()
  if (!props.active || !target.value || !report.value || !src || sourceKey(src) !== sourceKey(props.source)) return
  if (focusedTime.value !== undefined) {
    const id = focusedTrade.value
    const loaded = new Set(target.value.getData().map(b => normalizeBarTime(b.time)))
    const marks: StudyFillMark[] = []
    for (const f of report.value.markers) {
      const active = f.time === focusedTime.value
      if (!active && (id === undefined || tradeByTime.value.get(f.time) !== id)) continue
      if (!loaded.has(f.time)) {
        locationHint.value = '部分成交超出已加载行情'
        continue
      }
      const buy = f.side === 'buy'
      marks.push({
        time: f.time, price: Number(f.price), side: f.side,
        color: active ? '#459aff' : undefined,
        label: (id === undefined ? '持仓' : '#' + id) + (buy ? ' 买' : ' 卖')
      })
    }
    showMarks(marks)
    return
  }
  const fills = showFills.value ? report.value.markers : []
  showMarks(fills.map(f => ({ time: f.time, price: Number(f.price), side: f.side })))
}
watch(showFills, drawMarkers)
function chartSurface(chart: Chart): HTMLElement | undefined {
  const surface = (chart as unknown as { container?: HTMLElement }).container
  return surface && typeof surface.addEventListener === 'function' ? surface : undefined
}
function clearFillSnap(chart: Chart | undefined) {
  if (!fillPlugin?.snap) return
  fillPlugin.snap = undefined
  try { chart?.requestRender() } catch { /* closed chart */ }
}
function snapFillPointer(event: MouseEvent) {
  const chart = target.value
  const surface = event.currentTarget as HTMLElement | null
  if (snappingFill || !chart || !fillPlugin || !surface?.getBoundingClientRect) return
  if (event.buttons) {
    clearFillSnap(chart)
    return
  }
  const rect = surface.getBoundingClientRect()
  const point = { x: event.clientX - rect.left, y: event.clientY - rect.top }
  const hit = hitFillSideArrow(fillPlugin.hits, point)
  if (!hit) {
    clearFillSnap(chart)
    return
  }
  const label = chart.formatPrice(hit.price)
  const changed = fillPlugin.snap?.price !== hit.price || fillPlugin.snap?.color !== hit.color || fillPlugin.snap?.label !== label
  fillPlugin.snap = { price: hit.price, label, color: hit.color }
  if (Math.abs(point.y - hit.y) >= 0.5) {
    snappingFill = true
    try { chart.setCrosshairPosition({ x: point.x, y: hit.y }) } catch { /* closed chart */ }
    snappingFill = false
  } else if (changed) {
    try { chart.requestRender() } catch { /* closed chart */ }
  }
}
function leaveFillSnap() {
  clearFillSnap(target.value)
}
watch(target, (chart, _, cleanup) => {
  if (!chart) return
  const surface = chartSurface(chart)
  if (!surface) return
  surface.addEventListener('mousemove', snapFillPointer)
  surface.addEventListener('mouseleave', leaveFillSnap)
  cleanup(() => {
    surface.removeEventListener('mousemove', snapFillPointer)
    surface.removeEventListener('mouseleave', leaveFillSnap)
  })
})
function clearFocus() {
  focusedTime.value = undefined
  locationHint.value = ''
  drawMarkers()
}

function cancel() {
  if (!runningId.value) return
  window.api.releaseStudy(runningId.value)
  runningId.value = ''
  progress.value = undefined
  status.value = '已取消'
  emit('ready', !!report.value && !stale.value)
}
// Hidden controls (e.g. a fixed budget in full mode) do not affect the run.
function effectiveSettings() {
  return JSON.stringify([
    draft.values, draft.local ? [draft.count, draft.offset] : null,
    draft.mode, draft.mode === 'amount' ? draft.amount : draft.mode === 'percent' ? draft.percent : null,
    draft.initialCash, draft.feePercent, draft.slipPercent
  ])
}
let appliedSettings: string | undefined
function dirty() {
  if (stale.value) return
  status.value = appliedSettings === effectiveSettings() ? '已完成' : '参数已修改'
  error.value = ''
  traceback.value = ''
}
function detach() {
  window.clearInterval(monitor)
  clearMarkers()
  target.value = undefined
}
function markStale(message: string) {
  stale.value = true
  if (!busy.value) status.value = '需重新运行'
  error.value = message
  traceback.value = ''
  emit('ready', false)
  detach()
}
function current() {
  if (!props.active || !snapshot.value || stale.value) return false
  try {
    const { chart, request } = capture(snapshot.value)
    const prev = snapshot.value
    if (!chart.getData().length) {
      clearMarkers()
      target.value = undefined
      return false
    }
    if (!props.frozen && JSON.stringify(request.bars) !== JSON.stringify(prev.bars)) {
      markStale('已收盘行情已改变，以下为原结果，请重新运行')
      return false
    }
    if (chart !== target.value) {
      clearMarkers()
      target.value = chart
      drawMarkers()
    }
    return true
  } catch {
    clearMarkers()
    target.value = undefined
    return false
  }
}
function monitorSource() {
  detach()
  if (!props.active || !snapshot.value || stale.value) return
  monitor = window.setInterval(current, 1000)
  current()
}
function chartBar(chart: Chart, time: number) {
  const want = normalizeBarTime(time)
  return chart.getData().find(bar => normalizeBarTime(bar.time) === want)
}
function tradeFillTimes(time: number) {
  const id = tradeByTime.value.get(time) ?? tradeByTime.value.get(normalizeBarTime(time))
  if (id === undefined || !report.value) return [time]
  const times = report.value.markers
    .filter(fill => (tradeByTime.value.get(fill.time) ?? tradeByTime.value.get(normalizeBarTime(fill.time))) === id)
    .map(fill => fill.time)
  return times.length ? times : [time]
}
function chartPriceRange(chart: Chart) {
  const range = (chart as unknown as {
    viewport?: { getState?: () => { priceRange?: { min: number; max: number } } }
  }).viewport?.getState?.().priceRange
  return range && Number.isFinite(range.min) && Number.isFinite(range.max) ? range : undefined
}
function revealTimes(chart: Chart, times: number[]) {
  const data = chart.getData()
  const indexes = times
    .map(time => data.findIndex(bar => normalizeBarTime(bar.time) === normalizeBarTime(time)))
    .filter(index => index >= 0)
  if (!indexes.length) return
  const i0 = Math.min(...indexes)
  const i1 = Math.max(...indexes)
  const mid = data[Math.round((i0 + i1) / 2)]
  try {
    const visible = chart.getVisibleTimeRange()
    const from = visible ? data.findIndex(bar => normalizeBarTime(bar.time) === normalizeBarTime(visible.from)) : -1
    const to = visible ? data.findIndex(bar => normalizeBarTime(bar.time) === normalizeBarTime(visible.to)) : -1
    const room = from >= 0 && to >= 0 ? Math.abs(to - from) + 1 : 0
    if (room > 0 && i1 - i0 + 3 > room && typeof chart.setVisibleRange === 'function') {
      const pad = Math.max(2, Math.ceil((i1 - i0 + 1) * 0.25))
      chart.setVisibleRange(data[Math.max(0, i0 - pad)].time, data[Math.min(data.length - 1, i1 + pad)].time)
    } else {
      chart.goToTime(mid.time)
    }
  } catch { /* closed chart */ }
  const marks = report.value?.markers.filter(fill =>
    times.some(time => normalizeBarTime(time) === normalizeBarTime(fill.time))
  ) ?? []
  const range = chartPriceRange(chart)
  if (!range || !marks.length) return
  const outside = marks.some(fill => {
    const price = Number(fill.price)
    return Number.isFinite(price) && (price < range.min || price > range.max)
  })
  if (!outside) return
  try { chart.setAutoScale(true) } catch { /* closed chart */ }
}
async function locate(time: number, focusFill = false) {
  if (stale.value) return
  overviewTime.value = undefined
  emit('revealChart')
  await nextTick()
  if (!current() || !target.value) {
    locationHint.value = '来源图格或行情尚未就绪，请加载后再次定位'
    return
  }
  // goToTime clamps out-of-range timestamps to the first or last loaded bar.
  if (!chartBar(target.value, time)) {
    clearFocus()
    locationHint.value = stamp(time) + ' 的 K 线尚未加载，请先补充图表历史'
    return
  }
  if (focusFill) {
    focusedTime.value = time
    locationHint.value = ''
    drawMarkers()
    revealTimes(target.value, tradeFillTimes(time))
  } else {
    if (focusedTime.value !== undefined || locationHint.value) clearFocus()
    revealTimes(target.value, [time])
  }
  if (view.value === 'overview') overviewTime.value = time
}
function showDecision(time: number) {
  if (view.value !== 'decisions') {
    view.value = 'decisions'
    review.reset()
  }
  review.select(time, true)
  void locate(time)
}
async function loadFills(id: string, count: number) {
  const fills: StudyFill[] = []
  for (let i = 0; fills.length < count; i++) {
    const rows = (await window.api.studyPage(id, 'fills', i)).fills
    if (!rows.length) break
    fills.push(...rows)
  }
  return fills
}
function locatedDecisionTime(located: number, fills: StudyFill[]) {
  const bar = normalizeBarTime(located)
  const ordered = [...fills].sort((a, b) => normalizeBarTime(a.time) - normalizeBarTime(b.time))
  const onBar = ordered.filter(fill => normalizeBarTime(fill.time) === bar)
  const fill = onBar.find(item => item.side === 'sell') ?? onBar[0]
  if (fill) return fill.signalTime
  const last = ordered.filter(item => normalizeBarTime(item.time) < bar).at(-1)
  if (last?.side === 'buy') return last.signalTime
  return located
}
async function viewLocatedDecision() {
  const located = overviewTime.value
  const data = report.value
  const id = resultId.value
  if (located === undefined || !data || !id) return
  try {
    const fills = data.fillCount ? await loadFills(id, data.fillCount) : []
    if (overviewTime.value !== located || resultId.value !== id) return
    const time = locatedDecisionTime(located, fills)
    if (view.value !== 'decisions') {
      view.value = 'decisions'
      review.reset()
    }
    review.select(time, true)
  } catch (e) {
    locationHint.value = String(e)
  }
}
function changePage(delta: number) {
  review.follow()
  pageIndex.value += delta
}
async function run(configureOnly = false) {
  if (props.frozen || !props.active || busy.value) return
  if (!configureOnly) {
    const decision = prepareStudy(props.source.workspace, props.strategy)
    if (decision === 'cancel') {
      if (!report.value) status.value = '待运行'
      return
    }
    if (decision === 'saved') {
      // Consume revision changes before assigning the new job id.
      await nextTick()
      if (props.frozen || !props.active || busy.value) return
    }
  }
  const id = crypto.randomUUID()
  runningId.value = id
  runRevision = props.revision
  emit('ready', false)
  status.value = '准备中'
  error.value = ''
  traceback.value = ''
  progress.value = undefined
  const unsubscribe = window.api.onStudyProgress(event => {
    if (id !== runningId.value || event.id !== id) return
    progress.value = event
    status.value = event.phase === 'history' ? '补齐历史' :
      event.done === event.total ? '生成报告' : '运行中'
  })
  try {
    const captured = configureOnly ? undefined : capture()
    if (!schema.value || schemaRevision !== props.revision) {
      const info = await window.api.describeStrategy(props.source.workspace, props.strategy, id)
      if (id !== runningId.value) return
      if (!info.fields) throw new Error('请更新 Python SDK 后再运行策略')
      schema.value = info
      schemaRevision = props.revision
      unmatchedInputs.value = Object.keys(values.value).filter(name =>
        !Object.hasOwn(info.fields, name) || typeof values.value[name] !== typeof info.fields[name].default)
      values.value = Object.fromEntries(Object.entries(info.fields).map(([name, field]) =>
        [name, typeof values.value[name] === typeof field.default ? values.value[name] : field.default]))
    }
    if (!captured) {
      runningId.value = ''
      status.value = '待运行'
      return
    }
    const { chart, request } = captured
    request.inputs = { ...values.value }
    request.warmup = warmup.value
    for (const [name, value] of Object.entries(request.inputs)) {
      if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('请输入有效参数 ' + name)
    }
    if (!Number.isInteger(request.warmup) || request.warmup < 0 || request.warmup > 100)
      throw new Error('预热根数应为 0–100 的整数')
    if (!request.history && request.bars.length <= request.warmup)
      throw new Error('已收盘行情不足，请先补充历史')
    const runZone = chart.getEffectiveTimeZone()
    request.timezone = typeof runZone === 'number'
      ? 'UTC' + (runZone < 0 ? '-' : '+') + Math.floor(Math.abs(runZone) / 60) + ':' + String(Math.abs(runZone) % 60).padStart(2, '0')
      : runZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    status.value = request.history ? '准备历史' : '启动回测'
    const settings = effectiveSettings()
    const result = await window.api.pythonStudy(request, id)
    if (id !== runningId.value) return
    if (!result.performance) throw new Error('请更新 Python SDK 后再运行基础回测报告')
    if (request.history && !result.snapshotId) throw new Error('本地历史快照未确认，请更新 SDK')
    if (result.strategy !== request.strategy || result.warmup !== request.warmup ||
        result.revision !== schema.value.revision) {
      schema.value = undefined
      throw new Error('策略版本已变更，请重新运行')
    }
    if (resultId.value) window.api.releaseStudy(resultId.value)
    detach()
    stale.value = false
    error.value = ''
    traceback.value = ''
    focusedTime.value = undefined
    locationHint.value = ''
    zone.value = runZone
    appliedSettings = settings
    snapshot.value = request
    resultId.value = id
    report.value = result
    runningId.value = ''
    status.value = '已完成'
    emit('ready', true)
    monitorSource()
  } catch (e) {
    if (id !== runningId.value) return
    window.api.releaseStudy(id)
    runningId.value = ''
    status.value = String(e).includes('回测超时') ? '已超时' : '运行失败'
    const message = e instanceof Error ? e.message : String(e)
    showFailure(message)
    schemaRevision = undefined
    emit('ready', !!report.value && !stale.value)
  } finally {
    unsubscribe()
  }
}

watch(() => props.active, monitorSource)
let schemaRevision: number | undefined
watch([() => props.revision, () => props.frozen], () => {
  if (!props.frozen && props.revision !== runRevision) {
    cancel()
    schema.value = undefined
    markStale('源码已更新，请重新运行')
  }
})
const config = reactive({
  strategy: props.strategy, draft, schema, warmup, busy, progress, status, previous, error,
  run: () => run(), cancel
})
watch(() => props.active && !props.frozen, (enabled, _, cleanup) => {
  if (!enabled) return
  activeConfig.value = config
  cleanup(() => { if (activeConfig.value === config) activeConfig.value = undefined })
}, { immediate: true })
watch(draft, () => {
  if (!busy.value) dirty()
  emit('inputs', { ...draft, values: { ...draft.values } })
}, { flush: 'sync' })
void run(props.configureOnly)
onBeforeUnmount(() => {
  cancel()
  detach()
  if (resultId.value) window.api.releaseStudy(resultId.value)
})
</script>

<template>
  <section class="study">
    <header>
      <strong>{{ strategy }}</strong>
      <span>{{ source.exchange }} · {{ source.product }} · {{ source.symbol }} · {{ source.timeframe }}</span>
      <span v-if="frozen && revision !== runRevision" class="pending">源码已更新 · 保留原版本</span>
      <span v-if="frozen">只读 · 仅本次会话 · {{ snapshot?.history ? '本地历史' : '图表行情' }}</span>
      <button v-else-if="active" @click="openConfig">回测配置</button>
      <button v-else-if="!busy" @click="emit('revealChart')">返回来源图格后可重新运行</button>
      <span v-if="!frozen" role="status" :class="{ pending: previous || busy }">
        {{ status }}
        <template v-if="busy && progress">
          <progress :value="progress.done" :max="progress.total" /> {{ progress.done }}/{{ progress.total }}
        </template>
        <template v-if="previous"> · 显示上次成功报告</template>
      </span>
      <button v-if="busy" class="cancel" @click="cancel">取消回测</button>
      <button v-if="overviewTime !== undefined" @click="viewLocatedDecision">查看决策</button>
      <button v-if="overviewTime !== undefined" @click="overviewTime = undefined">清除定位</button>
      <label v-if="report?.lines?.length" title="只切换当前报告的策略线，不重新计算">
        <input type="checkbox" v-model="showLines" />策略图层
      </label>
      <template v-if="focusedTime !== undefined">
        <span class="focus-label" role="status">仅看{{ focusedTrade ? '交易 #' + focusedTrade : '未平仓买入' }} · 蓝色为选中点</span>
        <button @click="clearFocus">退出聚焦</button>
      </template>
      <template v-else-if="report">
        <label title="绿色正三角为模拟买入，红色倒三角为模拟卖出；侧面箭头指向成交价"><input type="checkbox" v-model="showFills" />成交箭头</label>
      </template>
    </header>
    <div v-if="locationHint" role="status" class="caption">{{ locationHint }}</div>
    <div v-if="unmatchedInputs.length && !frozen" role="status" class="caption">
      未沿用旧参数 {{ unmatchedInputs.join('、') }}，请在回测配置中核对。
    </div>
    <template v-if="error && !frozen">
      <pre role="status">{{ error }}</pre>
      <details v-if="traceback" class="traceback">
        <summary>查看错误详情</summary>
        <pre>{{ traceback }}</pre>
      </details>
    </template>
    <div v-else-if="!report && !busy" class="empty">请在「回测配置」中确认参数并运行 {{ strategy }}</div>
    <template v-if="snapshot && report">
      <div class="caption">
        {{ zoneLabel }} · {{ stamp(startTime) }} — {{ stamp(report.performance.curve[report.performance.curve.length - 1].time) }}
        · 统计 {{ report.performance.curve.length }} 根 · 另预热 {{ snapshot.warmup }} 根 · 版本 {{ report.revision.slice(0,8) }}
        <template v-if="showLines && lineIndex >= 0">
          <span v-for="line in report.lines" :key="line.name" class="focus-label">
            · 决策{{ line.name }} {{ line.values[lineIndex] == null ? '—' : number(line.values[lineIndex]!) }}
          </span>
        </template>
        <span v-for="(value, name) in report.inputs" :key="name"> · {{ name }}={{ value }}</span>
        <span> · 初始 {{ number(report.performance.initial) }} · 费率 {{ number(Number(report.performance.feeRate) * 100) }}% · 滑点 {{ number(Number(report.performance.slippage) * 100) }}%</span>
        <span> · 默认仓位 {{ sizeLabel(report.defaultSize) }}</span>
        <span v-if="report.snapshotId" :title="report.snapshotId"> · 行情快照 {{ report.snapshotId.slice(0,12) }}</span>
      </div>
      <nav>
        <button :class="{ selected: view === 'overview' }" @click="view = 'overview'">绩效概览</button>
        <button :class="{ selected: view === 'trades' }" @click="view = 'trades'">交易记录 {{ report.tradeCount }}</button>
        <button :class="{ selected: view === 'fills' }" @click="view = 'fills'">成交明细 {{ report.fillCount }}</button>
        <button :class="{ selected: view === 'decisions' }" @click="view = 'decisions'">决策记录 {{ report.decisionCount }}</button>
        <button :class="{ selected: view === 'info' }" @click="view = 'info'">运行信息</button>
        <span v-if="view === 'trades'">仅统计已平仓交易 · {{ report.performance.openTime === null ? '期末空仓' : '另有 1 笔未平仓' }}</span>
        <template v-if="view !== 'overview' && pages > 1">
          <button :disabled="pageIndex === 0" @click="changePage(-1)">上一页</button>
          {{ pageIndex + 1 }} / {{ pages }}
          <button :disabled="pageIndex + 1 >= pages" @click="changePage(1)">下一页</button>
        </template>
      </nav>
      <div v-if="view === 'decisions'" class="filters">
        <label v-for="(name, i) in report.checkNames" :key="name">
          {{ name }}
          <select v-model="filters[i]" :aria-label="name + '筛选'">
            <option value="">全部</option><option value="1">成立</option>
            <option value="0">不成立</option><option value="-">未评估</option>
          </select>
        </label>
        <label v-if="comparisons" title="与本根收盘比较，仅用于事后分析，不参与策略判断">
          确认后第 5 根
          <select v-model="outcomeFilter" aria-label="后续表现筛选">
            <option value="">全部</option>
            <option v-for="label in ['上涨', '持平', '下跌', '后续不足']" :key="label">{{ label }}</option>
          </select>
        </label>
        <button v-if="filters.some(Boolean) || outcomeFilter" @click="review.reset()">清空筛选</button>
        <span>{{ totalRows }} / {{ report.decisionCount }} 根</span>
        <button :aria-pressed="locked" :disabled="selected === undefined"
          @click="locked ? review.follow() : selected !== undefined && showDecision(selected)">
          {{ locked ? '已固定 · 恢复跟随' : '跟随十字光标 · 点击固定' }}
        </button>
        <span v-if="excluded">当前 K 线不在筛选结果内</span>
        <span v-else-if="selected !== undefined">开盘 {{ stamp(selected) }}</span>
      </div>
      <div class="scroll" :key="view + pageIndex">
        <StudyOverview v-if="view === 'overview'" :stats="report.performance" :equity="report.equity"
          :start="startTime" :located="overviewTime" :stamp="stamp" @locate="locate" @view-decision="viewLocatedDecision" />
        <StudyRunInfo v-else-if="view === 'info'" :report="report" :request="snapshot"
          :zone="zoneLabel" :sizing="sizeLabel(report.defaultSize)" :stamp="stamp" />
        <div v-else-if="pageError" class="empty">{{ pageError }}</div>
        <div v-else-if="!totalRows" class="empty">当前范围没有符合条件的记录</div>
        <div v-else-if="!page" class="empty">正在读取明细…</div>
        <table v-else-if="view === 'trades'">
          <thead><tr><th>编号</th><th>买入时间 ↗</th><th>卖出时间 ↗</th><th>入场理由 ↗</th><th>出场理由 ↗</th><th>买入价</th><th>卖出价</th><th>持仓根数</th><th>手续费</th><th>净损益</th><th>净收益率</th></tr></thead>
          <tbody><tr v-for="(t, i) in page.trades" :key="t.entryTime"
            class="trade" :class="{ focused: focusedTrade === pageIndex * pageSize + i + 1 }" @click="locate(t.entryTime, true)">
            <td> #{{ pageIndex * pageSize + i + 1 }}</td>
            <td><button :aria-pressed="focusedTime === t.entryTime" @click.stop="locate(t.entryTime, true)">{{ stamp(t.entryTime) }}</button></td>
            <td><button :aria-pressed="focusedTime === t.exitTime" @click.stop="locate(t.exitTime, true)">{{ stamp(t.exitTime) }}</button></td>
            <td><button :title="t.entryIntentId" @click.stop="showDecision(t.entrySignalTime)">{{ t.entryReason || '查看决策' }}</button></td>
            <td><button :title="t.exitIntentId" @click.stop="showDecision(t.exitSignalTime)">{{ t.exitReason || '查看决策' }}</button></td>
            <td>{{ number(t.entry) }}</td><td>{{ number(t.exit) }}</td><td>{{ t.bars }}</td>
            <td>{{ number(t.fees) }}</td><td>{{ number(t.pnl) }}</td><td>{{ (Number(t.returnRate)*100).toFixed(2) }}%</td>
          </tr></tbody>
        </table>
        <table v-else-if="view === 'fills'">
          <thead><tr><th>成交时间 ↗</th><th>决策来源 ↗</th><th>仓位来源 / 申请值</th><th>开盘价</th><th>成交价</th><th>数量</th><th>费用</th><th>剩余现金</th></tr></thead>
          <tbody><tr v-for="f in page.fills" :key="f.time"
            :class="{ focused: focusedTime === f.time }">
            <td><button @click="locate(f.time, true)">{{ stamp(f.time) }} {{ f.side === 'buy' ? '买' : '卖' }}</button></td>
            <td><button :title="f.intentId" @click="showDecision(f.signalTime)">{{ stamp(f.signalTime) }} · {{ f.reason || '查看决策' }}</button></td>
            <td>{{ f.sizing ? application(f.sizing) : '全部平仓' }}</td>
            <td>{{ number(f.openPrice) }}</td><td>{{ number(f.price) }}</td><td>{{ number(f.quantity) }}</td><td>{{ number(f.fee) }}</td><td>{{ number(f.cash) }}</td>
          </tr></tbody>
        </table>
        <table v-else ref="decisionTable" class="decisions">
          <thead><tr>
            <th>开盘标签 ↗ / 收盘确认</th>
            <th v-if="report.checkNames.length">条件</th>
            <th v-if="comparisons">收盘价 · 确认时 → 5 根后（仅复盘）</th>
            <th v-if="report.observationNames.length">观测值</th>
            <th>意图 / 理由</th><th>执行结果</th><th>收盘账户</th>
          </tr></thead>
          <tbody><tr v-for="d in page.decisions" :key="d.time"
            :class="{ focused: selected === d.time }" @click="showDecision(d.time)">
            <td><button :aria-pressed="locked && selected === d.time" @click.stop="showDecision(d.time)">{{ stamp(d.time) }}</button>
              <div class="muted">{{ stamp(d.available) }}</div>
            </td>
            <td v-if="report.checkNames.length">
              <div v-for="key in report.checkNames" :key="key">
                {{ key }}
                <span v-if="d.checks[key] === true" class="met">✓ 成立</span>
                <span v-else-if="d.checks[key] === false">✗ 不成立</span>
                <span v-else class="muted">未评估</span>
              </div>
            </td>
            <td v-if="comparisons" class="forward">
              {{ comparisons.get(d.time)?.label }}
              <div class="muted">{{ comparisons.get(d.time)?.close }} → {{ comparisons.get(d.time)?.later ?? '—' }}</div>
            </td>
            <td v-if="report.observationNames.length">
              <div v-for="key in report.observationNames" :key="key" :title="d.observations[key] ?? undefined">
                {{ key }} {{ typeof d.observations[key] === 'string' ? number(d.observations[key]) : '—' }}
              </div>
            </td>
            <td :title="d.intentId ?? undefined">{{ d.side === 'buy' ? '买入' : d.side === 'sell' ? '卖出' : '无意图' }}
              <div v-if="d.sizing">{{ application(d.sizing) }}</div>
              <div v-if="d.reason" class="muted">{{ d.reason }}</div>
            </td>
            <td>
              <template v-if="d.fillTime !== null && d.fillPrice !== null">
                <button @click.stop="review.follow(); locate(d.fillTime, true)">{{ stamp(d.fillTime) }} ↗</button>
                <div>成交价 {{ number(d.fillPrice) }}<template v-if="d.execution"> × {{ number(d.execution.quantity) }}</template></div>
                <template v-if="d.execution">
                  <div class="muted">开盘 {{ number(d.execution.open) }} · 费用 {{ number(d.execution.fee) }}</div>
                  <div class="muted">成交后现金 {{ number(d.execution.cash) }}</div>
                </template>
              </template>
              <template v-else-if="d.status === 'insufficient_cash' && d.rejectTime !== null">
                <button @click.stop="review.follow(); locate(d.rejectTime)">{{ stamp(d.rejectTime) }} ↗</button>
                <div>{{ outcome[d.status] }}</div>
                <div v-if="d.requiredCash" :title="d.requiredCash">含费需 {{ number(d.requiredCash) }}</div>
              </template>
              <template v-else>{{ outcome[d.status] }}</template>
            </td>
            <td>持仓 {{ number(d.quantity) }}<div>现金 {{ number(d.cash) }}</div>
              <div>权益 {{ number(d.equity) }}</div>
            </td>
          </tr></tbody>
        </table>
      </div>
    </template>
  </section>
</template>

<style scoped>
.study { height: 100%; display: flex; flex-direction: column; overflow: auto; background: var(--bg-panel); color: var(--text); font-size: 12px; font-variant-numeric: tabular-nums }
header, nav, .filters { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; padding: 6px 12px }
header, nav, .filters, .caption { flex: none }
button, input, select { background: var(--bg-active); border: 1px solid var(--border-soft); border-radius: 4px; padding: 3px 7px; color: inherit; font: inherit }
input[type=checkbox] { vertical-align: middle; accent-color: var(--accent) }
button { cursor: pointer }
button:disabled { cursor: default; opacity: .5 }
.pending { color: var(--accent) }
progress { width: 72px; height: 6px; vertical-align: middle; accent-color: var(--accent) }
button:hover, .selected { color: var(--accent); background: var(--bg-hover) }
.caption, .empty { padding: 3px 12px; color: var(--text-muted) }
.traceback { padding: 0 12px 6px; user-select: text }
.traceback summary { cursor: pointer }
pre { margin: 0; white-space: pre-wrap; padding: 6px 12px; color: var(--text-strong) }
.scroll { flex: 1; min-height: 110px; overflow: auto }
table { width: 100%; text-align: right; white-space: nowrap; border-collapse: collapse }
th, td { padding: 4px 10px; border-bottom: 1px solid var(--border-soft) }
th { position: sticky; top: 0; background: var(--bg-elevated); color: var(--text-muted); font-weight: normal }
td button { border: none; padding: 2px; background: none; color: var(--accent) }
tr:hover { background: var(--bg-hover) }
.decisions { text-align: left; line-height: 1.5 }
.decisions .muted { color: var(--text-muted) }
.decisions .met { color: var(--accent) }
.trade, .decisions tbody tr { cursor: pointer }
.decisions tr { scroll-margin-top: 32px }
.filters { background: var(--bg-elevated); gap: 6px 12px }
.filters span { color: var(--text-muted) }
.filters button[aria-pressed=true] { color: var(--accent) }
.focus-label { color: var(--accent) }
tr.focused { background: color-mix(in srgb, var(--accent) 14%, transparent); box-shadow: inset 3px 0 var(--accent) }
tr.focused td:first-child { color: var(--accent); font-weight: 600 }
td button[aria-pressed=true] { background: var(--accent); color: white; padding-inline: 5px }
</style>

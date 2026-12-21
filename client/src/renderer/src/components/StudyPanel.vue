<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import StudyOverview from './StudyOverview.vue'
import type { Chart } from '@tradecanvas/chart'
import type { StudyReport, StudyRequest } from '@shared/ipc'
import { chartHosts } from '../stores/chartHosts'
import { activeSource, sourceKey, type StudySource, type StudyInputs } from '../stores/study'
import { workspaceStore } from '../stores/workspace'
import { normalizeBarTime } from '../python/seriesCache'

const props = defineProps<{ active: boolean; source: StudySource; frozen: boolean; revision: number; initial?: StudyInputs }>()
const emit = defineEmits<{ revealChart: []; ready: [boolean]; inputs: [StudyInputs] }>()
const busy = ref(false)
const error = ref('')
const period = ref(props.initial?.period ?? 3)
const local = ref(props.initial?.local ?? false)
const count = ref(props.initial?.count ?? 720)
const offset = ref(props.initial?.offset ?? 0)
const startTime = computed(() => {
  const s = snapshot.value
  return s ? s.history?.start ?? s.bars[s.period].time : 0
})
const filter = ref('all')
const view = ref<'overview' | 'trades' | 'fills' | 'events'>('overview')
const showEvents = ref(false)
const showFills = ref(true)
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
const focusedTime = ref<number>()
const locationHint = ref('')
// Match actual fills, never the decision candle or the nearest visible bar.
const tradeByTime = computed(() => {
  const index = new Map<number, number>()
  report.value?.performance.trades.forEach((trade, i) => {
    index.set(trade.entryTime, i + 1)
    index.set(trade.exitTime, i + 1)
  })
  return index
})
const focusedTrade = computed(() => focusedTime.value === undefined
  ? undefined : tradeByTime.value.get(focusedTime.value))
let target: Chart | undefined
let markers: string[] = []
let generation = 0
const stale = ref(false)
let monitor: number | undefined

const rows = computed(() => (report.value?.events ?? []).filter(e =>
  filter.value === 'all' || (filter.value === 'negative' && e.forward !== null && e.forward < 0)
  || (filter.value === 'skipped' && e.fillTime === null)))
const stamp = (ms: number) => clock.value.format(ms + (typeof zone.value === 'number' ? zone.value * 60000 : 0))
const number = (v: number | string) => Number(v).toLocaleString('en-US', { maximumSignificantDigits: 9 })

function capture() {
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
  if (local.value) {
    if (tab.exchange !== 'okx') throw new Error('本地历史目前支持 OKX 现货，请切换到 OKX 或选择图表行情')
    if (!Number.isInteger(count.value) || count.value < 1 || count.value > 1000 ||
        !Number.isSafeInteger(offset.value) || offset.value < 0) throw new Error('统计根数应为 1–1000，向前偏移应为非负整数')
    const end = (Math.floor(asOfMs / interval) - offset.value) * interval
    history = snapshot.value?.history ?? { start: end - count.value * interval, end }
  }
  const bars = history ? [] : chart.getData().slice(-301)
    .map(b => ({ time: normalizeBarTime(b.time), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }))
    .filter(b => b.time + interval <= asOfMs).slice(-300)
  const request: StudyRequest = {
    workspace: workspaceStore.workspacePath.value, symbol, exchange: tab.exchange,
    product: tab.product, timeframe, period: period.value, asOfMs, bars, history
  }
  return { chart, request }
}

function clearMarkers() {
  for (const id of markers) {
    try { target?.removeSignalMarker(id) } catch { /* closed chart */ }
  }
  markers = []
}
function drawMarkers() {
  clearMarkers()
  const src = activeSource()
  if (!props.active || !target || !report.value || !src || sourceKey(src) !== sourceKey(props.source)) return
  if (focusedTime.value !== undefined) {
    const id = focusedTrade.value
    const loaded = new Set(target.getData().map(b => normalizeBarTime(b.time)))
    for (const f of report.value.fills) {
      const active = f.time === focusedTime.value
      if (!active && (id === undefined || tradeByTime.value.get(f.time) !== id)) continue
      if (!loaded.has(f.time)) {
        locationHint.value = '部分成交超出已加载行情'
        continue
      }
      const buy = f.side === 'buy'
      markers.push(target.addSignalMarker({
        time: f.time, price: Number(f.price), direction: buy ? 'long' : 'short',
        color: active ? '#459aff' : undefined, confidence: 1, source: 'HiveLogic S1',
        label: (id === undefined ? '持仓' : '#' + id) + (buy ? ' 买' : ' 卖')
      }))
    }
    return
  }
  const fills = showFills.value ? report.value.fills : []
  const occupied = new Set(fills.map(f => f.time))
  if (showEvents.value) {
    for (const e of report.value.events) {
      if (occupied.has(e.time)) continue
      markers.push(target.addSignalMarker({ time: e.time, price: e.close, direction: 'neutral',
        color: '#e7ae4b', confidence: 1, source: 'HiveLogic S1' }))
    }
  }
  for (const f of fills) {
    markers.push(target.addSignalMarker({ time: f.time, price: Number(f.price),
      direction: f.side === 'buy' ? 'long' : 'short', confidence: 1, source: 'HiveLogic S1' }))
  }
}
watch([showEvents, showFills], drawMarkers)
function clearFocus() {
  focusedTime.value = undefined
  locationHint.value = ''
  drawMarkers()
}

function invalidate(message = '') {
  generation++
  stale.value = false
  emit('ready', false)
  window.clearInterval(monitor)
  busy.value = false
  focusedTime.value = undefined
  locationHint.value = ''
  clearMarkers()
  target = undefined
  report.value = undefined
  snapshot.value = undefined
  error.value = message
}
function detach() {
  window.clearInterval(monitor)
  clearMarkers()
  target = undefined
}
function markStale(message: string) {
  stale.value = true
  error.value = message
  emit('ready', false)
  detach()
}
function current() {
  if (!props.active || !snapshot.value || stale.value) return false
  try {
    const { chart, request } = capture()
    const prev = snapshot.value
    zone.value = chart.getEffectiveTimeZone()
    if (!chart.getData().length) {
      clearMarkers()
      target = undefined
      return false
    }
    if (!props.frozen && JSON.stringify({ ...request, asOfMs: prev.asOfMs }) !== JSON.stringify(prev)) {
      markStale('已收盘行情已改变，以下为原结果，请重新运行')
      return false
    }
    if (chart !== target) {
      clearMarkers()
      target = chart
      drawMarkers()
    }
    return true
  } catch {
    clearMarkers()
    target = undefined
    return false
  }
}
function monitorSource() {
  detach()
  if (!props.active || !snapshot.value || stale.value) return
  monitor = window.setInterval(current, 1000)
  current()
}
async function locate(time: number, focusFill = false) {
  if (stale.value) return
  emit('revealChart')
  await nextTick()
  if (!current() || !target) {
    locationHint.value = '来源图格或行情尚未就绪，请加载后再次定位'
    return
  }
  // goToTime clamps out-of-range timestamps to the first or last loaded bar.
  if (!target.getData().some(b => normalizeBarTime(b.time) === time)) {
    clearFocus()
    locationHint.value = stamp(time) + ' 的 K 线尚未加载，请先补充图表历史'
    return
  }
  if (focusFill) {
    focusedTime.value = time
    locationHint.value = ''
    drawMarkers()
  } else if (focusedTime.value !== undefined || locationHint.value) clearFocus()
  target.goToTime(time)
}
async function run() {
  if (props.frozen || !props.active) return
  invalidate()
  runRevision.value = props.revision
  const token = generation
  try {
    const { chart, request } = capture()
    if (!Number.isInteger(period.value) || period.value < 1 || period.value > 100)
      throw new Error('突破周期应为 1–100 的整数')
    if (!request.history && request.bars.length <= period.value) throw new Error('已收盘行情不足，请先补充历史')
    zone.value = chart.getEffectiveTimeZone()
    emit('inputs', { period: period.value, local: local.value, count: count.value, offset: offset.value })
    snapshot.value = request
    busy.value = true
    monitorSource()
    const result = await window.api.pythonStudy(request)
    if (token !== generation) return
    if (!result.performance) throw new Error('请更新 Python SDK 后再运行基础回测报告')
    if (request.history && !result.snapshotId) throw new Error('本地历史快照未确认，请更新 SDK')
    report.value = result
    emit('ready', !stale.value)
    if (current()) drawMarkers()
  } catch (e) {
    if (token === generation) invalidate(String(e))
  } finally {
    if (token === generation) busy.value = false
  }
}

watch(() => props.active, monitorSource)
const runRevision = ref(props.revision)
watch([() => props.revision, () => props.frozen], () => {
  if (!props.frozen && props.revision !== runRevision.value) markStale('源码已更新，请重新运行')
})
void run()
watch([period, local, count, offset], () => { invalidate('参数已变更，请重新运行') })
onBeforeUnmount(() => invalidate())
</script>

<template>
  <section class="study">
    <header>
      <span v-if="snapshot">{{ snapshot.exchange }} · {{ snapshot.symbol }} · {{ snapshot.timeframe }}</span>
      <span v-if="frozen">只读 · 仅本次会话 · {{ local ? '本地历史' : '图表行情' }} · 周期 {{ period }}</span>
      <template v-else-if="active">
        <select v-model="local" aria-label="行情来源" :disabled="busy">
          <option :value="false">图表行情</option><option :value="true">本地历史 · OKX</option>
        </select>
        <template v-if="local">
          <label>统计 <input v-model.number="count" type="number" min="1" max="1000" /> 根</label>
          <label title="0 表示截至最近一根收盘，向前偏移可研究更早的区间">向前偏移 <input v-model.number="offset" type="number" min="0" /> 根</label>
        </template>
        <label>周期 <input v-model.number="period" type="number" min="1" max="100" /></label>
        <button :disabled="busy" @click="run">{{ busy ? (local ? '补齐历史并核对…' : '核对中…') : '重新运行' }}</button>
      </template>
      <button v-else @click="emit('revealChart')">返回来源图格后可重新运行</button>
      <template v-if="focusedTime !== undefined">
        <span class="focus-label" role="status">仅看{{ focusedTrade ? '交易 #' + focusedTrade : '未平仓买入' }} · 蓝色为选中点</span>
        <button @click="clearFocus">退出聚焦</button>
      </template>
      <template v-else-if="report">
        <label title="金色圆点。同根有成交时优先显示成交箭头。已加载收盘突破指标时建议关闭"><input type="checkbox" v-model="showEvents" />事件点</label>
        <label title="绿色向上为模拟买入，红色向下为模拟卖出"><input type="checkbox" v-model="showFills" />成交箭头</label>
      </template>
    </header>
    <div v-if="locationHint" role="status" class="caption">{{ locationHint }}</div>
    <pre v-if="error">{{ error }}</pre>
    <template v-if="snapshot && report">
      <div class="caption">
        {{ zoneLabel }} · {{ stamp(startTime) }} — {{ stamp(report.performance.curve[report.performance.curve.length - 1].time) }}
        · 统计 {{ report.performance.curve.length }} 根 · 另预热 {{ snapshot.period }} 根 · 版本 {{ report.revision.slice(0,8) }}
        <span v-if="report.snapshotId" :title="report.snapshotId"> · 行情快照 {{ report.snapshotId.slice(0,12) }}</span>
      </div>
      <nav>
        <button :class="{ selected: view === 'overview' }" @click="view = 'overview'">绩效概览</button>
        <button :class="{ selected: view === 'trades' }" @click="view = 'trades'">交易记录 {{ report.performance.trades.length }}</button>
        <button :class="{ selected: view === 'fills' }" @click="view = 'fills'">成交明细 {{ report.fills.length }}</button>
        <button :class="{ selected: view === 'events' }" @click="view = 'events'">突破事件 {{ report.events.length }}</button>
        <template v-if="view === 'events'">
          <select v-model="filter"><option value="all">全部</option><option value="negative">反例 · 后续下跌</option><option value="skipped">未成交</option></select>
          涨 {{ report.outcomes.up }} · 平 {{ report.outcomes.flat }} · 跌 {{ report.outcomes.down }} · 不足 {{ report.outcomes.incomplete }}
        </template>
        <span v-if="view === 'trades'">仅统计已平仓交易 · {{ report.performance.openTime === null ? '期末空仓' : '另有 1 笔未平仓' }}</span>
      </nav>
      <div class="scroll" :key="view">
        <StudyOverview v-if="view === 'overview'" :stats="report.performance" :equity="report.equity"
          :start="startTime" :stamp="stamp" @locate="locate" />
        <table v-else-if="view === 'trades'">
          <thead><tr><th>编号</th><th>买入时间 ↗</th><th>卖出时间 ↗</th><th>买入价</th><th>卖出价</th><th>持仓根数</th><th>手续费</th><th>净损益</th><th>净收益率</th></tr></thead>
          <tbody><tr v-for="(t, i) in report.performance.trades" :key="t.entryTime"
            class="trade" :class="{ focused: focusedTrade === i + 1 }" @click="locate(t.entryTime, true)">
            <td>#{{ i + 1 }}</td>
            <td><button :aria-pressed="focusedTime === t.entryTime" @click.stop="locate(t.entryTime, true)">{{ stamp(t.entryTime) }}</button></td>
            <td><button :aria-pressed="focusedTime === t.exitTime" @click.stop="locate(t.exitTime, true)">{{ stamp(t.exitTime) }}</button></td>
            <td>{{ number(t.entry) }}</td><td>{{ number(t.exit) }}</td><td>{{ t.bars }}</td>
            <td>{{ number(t.fees) }}</td><td>{{ number(t.pnl) }}</td><td>{{ (Number(t.returnRate)*100).toFixed(2) }}%</td>
          </tr></tbody>
        </table>
        <table v-else-if="view === 'events'">
          <thead><tr><th>事件开盘 ↗</th><th>收盘确认 ↗</th><th>前高</th><th>收盘</th><th title="确认收盘至第 5 根收盘，不含成本，窗口可能重叠">后 5 根涨跌</th><th>模拟买入</th></tr></thead>
          <tbody>
            <tr v-for="e in rows" :key="e.time">
              <td><button @click="locate(e.time)">{{ stamp(e.time) }}</button></td>
              <td><button @click="locate(e.time)">{{ stamp(e.available) }}</button></td>
              <td>{{ number(e.threshold) }}</td><td>{{ number(e.close) }}</td>
              <td>{{ e.forward === null ? '样本不足' : (e.forward*100).toFixed(2)+'%' }}</td>
              <td><button v-if="e.fillTime !== null" @click="locate(e.fillTime, true)">{{ stamp(e.fillTime) }} ↗</button>
                <span v-else>{{ e.status === 'already_long' ? '已有持仓' : '无下一根' }}</span></td>
            </tr>
          </tbody>
        </table>
        <table v-else>
          <thead><tr><th>成交时间 ↗</th><th>决策来源 ↗</th><th>成交价</th><th>数量</th><th>费用</th><th>剩余现金</th></tr></thead>
          <tbody><tr v-for="f in report.fills" :key="f.time"
            :class="{ focused: focusedTime === f.time }">
            <td><button @click="locate(f.time, true)">{{ stamp(f.time) }} {{ f.side === 'buy' ? '买' : '卖' }}</button></td>
            <td><button @click="locate(f.signalTime)">{{ f.reason }}</button></td>
            <td>{{ number(f.price) }}</td><td>{{ number(f.quantity) }}</td><td>{{ number(f.fee) }}</td><td>{{ number(f.cash) }}</td>
          </tr></tbody>
        </table>
        <div v-if="(view === 'events' && !rows.length) || (view === 'trades' && !report.performance.trades.length) || (view === 'fills' && !report.fills.length)" class="empty">当前范围没有符合条件的记录</div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.study { height: 100%; display: flex; flex-direction: column; overflow: auto; background: var(--bg-panel); color: var(--text); font-size: 12px; font-variant-numeric: tabular-nums }
header, nav { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; padding: 6px 12px }
header, nav, .caption { flex: none }
button, input, select { background: var(--bg-active); border: 1px solid var(--border-soft); border-radius: 4px; padding: 3px 7px; color: inherit; font: inherit }
input[type=number] { width: 54px }
input[type=checkbox] { vertical-align: middle; accent-color: var(--accent) }
button, select { cursor: pointer }
button:hover, .selected { color: var(--accent); background: var(--bg-hover) }
.caption, .empty { padding: 3px 12px; color: var(--text-muted) }
pre { margin: 0; white-space: pre-wrap; padding: 6px 12px; color: var(--text-strong) }
.scroll { flex: 1; min-height: 110px; overflow: auto }
table { width: 100%; text-align: right; white-space: nowrap; border-collapse: collapse }
th, td { padding: 4px 10px; border-bottom: 1px solid var(--border-soft) }
th { position: sticky; top: 0; background: var(--bg-elevated); color: var(--text-muted); font-weight: normal }
td button { border: none; padding: 2px; background: none; color: var(--accent) }
tr:hover { background: var(--bg-hover) }
.trade { cursor: pointer }
.focus-label { color: var(--accent) }
tr.focused { background: color-mix(in srgb, var(--accent) 14%, transparent); box-shadow: inset 3px 0 var(--accent) }
tr.focused td:first-child { color: var(--accent); font-weight: 600 }
td button[aria-pressed=true] { background: var(--accent); color: white; padding-inline: 5px }
</style>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { StudyPerformance } from '@shared/ipc'

const props = defineProps<{
  stats: StudyPerformance
  equity: string
  start: number
  located?: number
  stamp: (time: number) => string
}>()
const emit = defineEmits<{ locate: [time: number]; viewDecision: [] }>()
const fmt = (n: string | null) => n === null ? '—' : Number(n).toLocaleString('en-US', {
  minimumFractionDigits: 2, maximumFractionDigits: 2
})
const pct = (n: string | null) => n === null ? '—' : (Number(n) * 100).toFixed(2) + '%'
const tone = (n: string) => Number(n) > 0 ? 'positive' : Number(n) < 0 ? 'negative' : ''
const points = computed(() => [
  { time: props.start, equity: props.stats.initial, drawdown: '0' },
  ...props.stats.curve
])
function line(values: number[]) {
  const min = Math.min(...values)
  const range = Math.max(...values) - min
  // Keep both extrema per bucket at their original x positions. Inspection uses every bar.
  const indices = [0]
  const stride = Math.ceil(values.length / 200)
  for (let i = 1; i < values.length - 1; i += stride) {
    let low = i, high = i
    for (let j = i + 1; j < Math.min(i + stride, values.length - 1); j++) {
      if (values[j] < values[low]) low = j
      if (values[j] > values[high]) high = j
    }
    indices.push(Math.min(low, high))
    if (low !== high) indices.push(Math.max(low, high))
  }
  indices.push(values.length - 1)
  return indices.map(i =>
    (1000 * i / (values.length - 1)) + ',' + (range ? 57 - 54 * (values[i] - min) / range : 30)
  ).join(' ')
}
const equityLine = computed(() => line(points.value.map(p => Number(p.equity))))
const ddLine = computed(() => line(points.value.map(p => -Number(p.drawdown))))
const hover = ref<number>()
const picked = ref<number>()
const pinned = computed(() => props.located === undefined ? undefined : picked.value)
const index = computed(() => Math.min(hover.value ?? pinned.value ?? Infinity, points.value.length - 1))
const point = computed(() => points.value[index.value])
// The curve uses close instants. The chart indexes each candle by its open.
function locateEquity(time: number) {
  picked.value = Math.max(0, points.value.findIndex(p => p.time === time))
  emit('locate', points.value[Math.max(0, picked.value - 1)].time)
}
function inspect(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  hover.value = Math.max(0, Math.round((event.clientX - rect.left) / rect.width * (points.value.length - 1)))
}
</script>

<template>
  <div class="overview">
    <div class="metrics">
      <div title="期末权益减初始资金，含浮盈亏和已发生成本">净损益
        <strong :class="tone(stats.net)">{{ fmt(stats.net) }} · {{ pct(stats.returnRate) }}</strong>
        已实现 {{ fmt(stats.realized) }} · 浮动 {{ fmt(stats.unrealized) }}
      </div>
      <div title="扣费后盈利笔数 ÷ 全部已平仓笔数，含持平交易">胜率 · 已平仓 {{ stats.wins + stats.losses + stats.flat }} 笔
        <strong>{{ pct(stats.winRate) }}</strong>
        盈 {{ stats.wins }} · 亏 {{ stats.losses }} · 平 {{ stats.flat }}
        <button v-if="stats.openTime !== null" @click="picked = undefined; emit('locate', stats.openTime)">持仓中 ↗</button>
      </div>
      <div title="从初始权益及历次收盘权益高点到后续收盘低点的最大跌幅，金额对应同一次回撤">最大回撤 · 收盘
        <strong :class="{ negative: Number(stats.maxDrawdown) > 0 }">{{ pct(stats.maxDrawdown) }} · {{ fmt(stats.drawdownAmount) }}</strong>
        <template v-if="stats.peakTime !== null && stats.troughTime !== null">
          <button @click="locateEquity(stats.peakTime)">{{ stamp(stats.peakTime).slice(5) }}</button> →
          <button @click="locateEquity(stats.troughTime)">{{ stamp(stats.troughTime).slice(5) }}</button>
        </template>
        <template v-else>无回撤</template>
      </div>
      <div>期末权益
        <strong>{{ fmt(equity) }}</strong>
        初始 {{ fmt(stats.initial) }} · {{ stats.openTime === null ? '空仓' : '持仓按末根收盘估值' }}
      </div>
    </div>
    <div class="details">
      <div class="plot" @mousemove="inspect" @mouseleave="hover = undefined" @click="inspect($event); locateEquity(point.time)">
        <div>{{ stamp(point.time) }}　<span class="blue">权益 {{ fmt(point.equity) }}</span>　<span class="negative">回撤 {{ pct(point.drawdown) }}</span> ↗
          <button v-if="located !== undefined" @click.stop="emit('viewDecision')">查看决策</button>
        </div>
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-label="收盘权益与回撤曲线">
          <polyline :points="equityLine" stroke="var(--accent)" />
          <polyline :points="ddLine" transform="translate(0 64) scale(1 .6)" stroke="#eb6969" />
          <line v-if="pinned !== undefined" :x1="1000 * pinned / (points.length - 1)" y1="0"
            :x2="1000 * pinned / (points.length - 1)" y2="100" stroke="#83caff" stroke-width="2" vector-effect="non-scaling-stroke" />
          <line v-if="index !== pinned" :x1="1000 * index / (points.length - 1)" y1="0" :x2="1000 * index / (points.length - 1)" y2="100" stroke="currentColor" />
        </svg>
      </div>
      <dl>
        <dt title="已平仓交易的平均净盈利和平均净亏损">平均盈利 / 亏损</dt><dd>{{ fmt(stats.avgWin) }} / {{ fmt(stats.avgLoss) }}</dd>
        <dt title="平均盈利 ÷ 平均亏损绝对值，盈利总额 ÷ 亏损总额绝对值">盈亏比 / 盈利因子</dt><dd>{{ fmt(stats.payoff) }} / {{ fmt(stats.profitFactor) }}</dd>
        <dt>平均持仓 · 已平仓</dt><dd>{{ fmt(stats.avgBars) }} 根</dd>
        <dt title="预热结束首根开盘全仓买入，计入买入费和滑点，按末根收盘估值">买入持有收益率</dt><dd>{{ pct(stats.benchmark) }}</dd>
        <dt title="逐笔手续费和相对开盘价的滑点成本，均已计入权益">手续费 / 滑点成本</dt><dd>{{ fmt(stats.fees) }} / {{ fmt(stats.slipCost) }}</dd>
      </dl>
    </div>
    <footer>单边费率 {{ pct(stats.feeRate) }} · 单边滑点 {{ pct(stats.slippage) }} · 金额按报价币计 · — 表示样本不足或分母为零</footer>
  </div>
</template>

<style scoped>
.overview { display: flex; flex-direction: column; box-sizing: border-box; min-height: 100%; padding: 4px 12px 10px; color: var(--text-muted) }
.metrics { display: grid; grid-template-columns: repeat(auto-fit,minmax(205px,1fr)); gap: 10px }
strong { display: block; margin: 3px 0; font-size: 17px; color: var(--text-strong) }
.blue { color: var(--accent) }
.positive { color: #21bb95 }
.negative { color: #eb6969 }
button { font: inherit; color: var(--accent); cursor: pointer; background: transparent; border: none; padding: 0 }
.details { flex: 1 0 auto; display: flex; flex-wrap: wrap; gap: 18px; margin: 10px 0; padding-top: 8px; border-top: 1px solid var(--border-soft) }
.plot { display: flex; flex-direction: column; flex: 2 1 320px; cursor: crosshair }
svg { display: block; flex: 1 0 88px; width: 100%; height: 88px; margin-top: 4px }
polyline { fill: none; stroke-width: 1.5; vector-effect: non-scaling-stroke }
dl { align-content: start; flex: 1 1 240px; display: grid; grid-template-columns: 1fr auto; margin: 0; gap: 5px }
dd { text-align: right; margin: 0; color: var(--text) }
</style>

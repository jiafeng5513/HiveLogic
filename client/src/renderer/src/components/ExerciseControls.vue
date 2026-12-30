<script setup lang="ts">
import { computed, ref } from 'vue'
import type { LessonChart } from '../../../shared/courses'
import { compareLine, describePoint, tools } from '../learning/drawings'
import type { useLessonDrawings } from '../learning/useLessonDrawings'

const props = defineProps<{ drawing: ReturnType<typeof useLessonDrawings>; spec: LessonChart }>()
const { reference, referenceError, first, mode, frozen, current, revealing, status, revealError } = props.drawing
const frozenId = ref('')
const selected = computed(() => frozen.value ? first.value?.drawings.find(d => d.id === frozenId.value) : current.value)
const referenceId = ref('')
const matches = computed(() => reference.value?.drawings.filter(d => d.kind === selected.value?.kind) ?? [])
const comparison = computed(() => {
  const mine = selected.value
  const other = matches.value.find(d => d.id === referenceId.value) ?? matches.value[0]
  if (mode.value !== 'compare' || !mine || !other) return
  const bars = props.spec.bars, time = reference.value?.targetTime ?? bars[bars.length - 1].time
  const a = compareLine(mine, bars, time), b = compareLine(other, bars, time)
  return { mine, other, a, b, time: new Date(time).toISOString().slice(0, 16).replace('T', ' ') }
})
const format = (n: number) => Number(n.toPrecision(10))
</script>

<template>
  <section class="compare">
    <div class="modes">
      <button :aria-pressed="mode === 'original'" @click="mode = 'original'">原始行情</button>
      <button :aria-pressed="mode === 'mine'" @click="mode = 'mine'; frozen = false">我的作图</button>
      <button v-if="spec.exercise?.reference && !reference" :disabled="revealing || status.locked || !!referenceError" @click="drawing.reveal('reference')">查看参考</button>
      <template v-if="reference">
        <button :aria-pressed="mode === 'answer'" @click="mode = 'answer'">参考答案</button>
        <button :aria-pressed="mode === 'compare'" @click="mode = 'compare'">叠加对照</button>
      </template>
      <label v-if="first && (mode === 'mine' || mode === 'compare')"><input type="checkbox" v-model="frozen" />首次作答（只读）</label>
      <span v-else-if="!first">首次查看参考或揭晓将固定当前作图</span>
    </div>
    <div v-if="mode === 'compare' || mode === 'answer'" class="modes">
      <span v-if="mode === 'compare'" class="mine">━ {{ frozen ? '首次作答' : '我的作图' }}</span>
      <span class="answer-key">┄ 教材参考（只读）</span>
      <select v-if="frozen && mode === 'compare' && first?.drawings.length" aria-label="选择首次标注" v-model="frozenId">
        <option value="">选择首次标注</option>
        <option v-for="d in first.drawings" :key="d.id" :value="d.id">{{ tools[d.kind] }} · {{ d.id }}</option>
      </select>
      <span v-else-if="mode === 'compare' && !comparison && !frozen">展开作图，选中与参考同类的标注进行比较</span>
    </div>
    <span v-if="frozen && mode !== 'original' && mode !== 'answer' && !first?.drawings.length">首次为空白作答</span>
    <div v-if="comparison" class="values">
      <label v-if="matches.length > 1">对照对象
        <select :value="comparison.other.id" @change="referenceId = ($event.target as HTMLSelectElement).value">
          <option v-for="(d, i) in matches" :key="d.id" :value="d.id">{{ tools[d.kind] }} {{ i + 1 }} · {{ d.points.map(p => p.price).join(' → ') }}</option>
        </select>
      </label>
      <div>个人锚点：{{ comparison.mine.points.map(describePoint).join(' → ') }}</div>
      <div>参考锚点：{{ comparison.other.points.map(describePoint).join(' → ') }}</div>
      <template v-if="comparison.a && comparison.b">
        <div>斜率（每根） · 个人 {{ format(comparison.a.slope) }} / 参考 {{ format(comparison.b.slope) }}</div>
        <div>{{ comparison.time }} UTC 延长线值 · 个人 {{ format(comparison.a.value) }} / 参考 {{ format(comparison.b.value) }} · 差值 {{ format(comparison.a.value - comparison.b.value) }}</div>
      </template>
    </div>
    <div v-if="referenceError" role="alert">{{ referenceError }}</div>
    <div v-if="revealError" role="alert">{{ revealError }}</div>
  </section>
</template>

<style scoped>
.compare { padding:0 12px 6px; font-size:12px; color:var(--text-muted); line-height:1.6 }
.modes { display:flex; gap:5px 9px; align-items:center; flex-wrap:wrap }
button,select { max-width:100%; border:1px solid var(--border); border-radius:5px; padding:3px 7px; background:var(--bg-elevated); color:var(--text) }
button[aria-pressed=true] { background:var(--accent-soft); color:var(--accent) }
.mine { color:#80d9ff }.answer-key { color:#ffad48 }.values { color:var(--text); font-variant-numeric:tabular-nums }
[role=alert] { color:var(--warn) }
</style>

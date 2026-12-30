<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowReactive } from 'vue'
import type { LessonBlock } from '../../../shared/courses'
import type { Drawing } from '../../../shared/lessonDrawings'
import { renderMarkdown } from '../utils/markdown'
import { flushExercises } from '../learning/exerciseSession'
import { stageBlocks } from '../learning/stageBlocks'
import LessonChart from './LessonChart.vue'

const props = defineProps<{
  after?: LessonBlock[]; block: LessonBlock; root: string; course: string; version: string; chapter: string
  preview: boolean; active: boolean; inherited?: Drawing[]
}>()
const chart = ref<InstanceType<typeof LessonChart>>()
const ex = computed(() => props.block.kind === 'chart' ? props.block.chart.exercise : undefined)
const location = computed(() => ex.value && ({ root: props.root, preview: props.preview, key: {
  course: props.course, version: props.version, chapter: props.chapter, exercise: ex.value.id,
  stage: ex.value.stage, exerciseRevision: ex.value.revision, dataDigest: ex.value.dataDigest
} }))
const targets = computed(() => props.block.kind === 'entry' ? [props.block.stage] : ex.value?.next ?? [])
const sections = shallowReactive<Record<string, { blocks: LessonBlock[]; inherited?: Drawing[] }>>(Object.create(null))
const visible = ref<Record<string, boolean>>(Object.create(null))
const generation = ref(0), resetting = ref(false)
const pending = ref(''), error = ref('')
let disposed = false
onBeforeUnmount(() => { disposed = true })
async function resetExercise() {
  const loc = location.value
  if (!loc || resetting.value || pending.value) return
  resetting.value = true
  error.value = ''
  try {
    if (loc.preview) {
      if (!window.confirm('重做本题及所有已展开的后续阶段？本次预览标注将清空。')) return
    } else {
      if (!await flushExercises(props.course, loc.key)) throw Error('请先解决未保存的标注')
      const request = { action: 'resetExercise' as const, key: loc.key }
      const result = await window.api.courses(props.root, request)
      if (disposed || !('resetPlan' in result) || !result.resetPlan) return
      const { stages, token } = result.resetPlan
      const names: Record<string, string> = { question: '题图', test: '第三点', break: '跌破', wick: '刺穿', close: '收破', a: '甲', b: '乙', c: '丙' }
      if (!window.confirm('重做整题？将重置以下阶段的标注及首次作答，原记录和草稿会另存备份。\n' +
        stages.map(s => names[s] ?? s).join('、'))) return
      await window.api.courses(props.root, { ...request, confirm: token })
    }
    for (const target of targets.value) delete sections[target]
    visible.value = Object.create(null)
    generation.value++
  } catch (e) { error.value = String(e) }
  finally { resetting.value = false }
}
function label(target: string, i: number) {
  const title = props.block.kind === 'entry'
    ? '独立练习' + (['alternate', 'neck-hold'].includes(props.block.exercise) ? '二' : '一')
    : targets.value.length > 1 ? `分支${'甲乙丙'[i] ?? i + 1}` : '下一步'
  if (sections[target]) return (visible.value[target] ? '收起' : '展开') + title
  return (props.block.kind === 'entry' ? '打开' : '揭晓') + title
}
async function reveal(target: string) {
  if (pending.value) return
  if (sections[target]) { visible.value[target] = !visible.value[target]; return }
  pending.value = target
  error.value = ''
  try {
    let blocks: LessonBlock[] | undefined
    if (props.block.kind === 'entry') {
      const result = await window.api.courses(props.root, { action: 'startExercise', id: props.course,
        chapter: props.chapter, exercise: props.block.exercise, stage: target, preview: props.preview })
      if ('blocks' in result) blocks = result.blocks
    } else blocks = await chart.value?.reveal?.(target)
    if (disposed || !blocks) return
    sections[target] = { blocks, inherited: props.preview ? chart.value?.attempt?.drawings : undefined }
    visible.value[target] = true
  } catch (e) { if (!disposed) error.value = String(e) }
  finally { pending.value = '' }
}
</script>

<template>
  <div v-if="ex" class="stage-chart" :inert="resetting">
    <LessonChart :key="generation" v-if="block.kind === 'chart'" ref="chart" :spec="block.chart" :active="active"
      :practice="!!ex" :location="location" :inherited="ex.inherit === false ? undefined : inherited" />
  </div>
  <LessonChart v-else-if="block.kind === 'chart'" :spec="block.chart" :active="active" />
  <div v-else-if="block.kind === 'markdown'" v-html="renderMarkdown(block.text, { links: false })" />
  <details v-else-if="block.kind === 'answer'" class="answer">
    <summary>{{ block.title }}</summary><div v-html="renderMarkdown(block.text, { links: false })" />
  </details>
  <figure v-else-if="block.kind === 'image'" class="lesson-image">
    <img :src="block.src" :alt="block.alt"><figcaption>{{ block.alt }}</figcaption>
  </figure>
  <p v-else-if="block.kind === 'error'" role="alert">{{ block.message }}</p>
  <LessonStage v-for="(part, i) in after" :key="i" :block="part" :course="course" :version="version"
    :root="root" :chapter="chapter" :preview="preview" :active="active" />
  <div v-if="targets.length || (chart?.attempt && !ex?.parent)" class="steps">
    <button v-for="(target, i) in targets" :key="target" :disabled="!!pending || resetting || chart?.revealing" :aria-expanded="!!visible[target]"
      class="reveal-step" @click="reveal(target)">{{ pending === target ? '读取中…' : label(target, i) }}</button>
    <button v-if="chart?.attempt && !ex?.parent" class="reveal-step reset-exercise"
      :disabled="!!pending || resetting || chart.revealing" @click="resetExercise">重做整题</button>
    <span v-if="error" role="alert">{{ error }}</span>
  </div>
  <template v-for="target in targets" :key="target">
    <div v-if="sections[target]" v-show="visible[target]" :inert="resetting" class="stage-body">
      <LessonStage v-for="({ block: part, after: tail }, i) in stageBlocks(sections[target].blocks)" :after="tail" :key="i" :block="part" :course="course" :version="version"
        :root="root" :chapter="chapter" :preview="preview" :active="active && visible[target]" :inherited="sections[target].inherited" />
    </div>
  </template>
</template>

<style scoped>
.steps { display:flex; flex-wrap:wrap; gap:8px; margin:12px 0 }
.reveal-step { padding:6px 12px; color:var(--accent); border:1px solid var(--border); border-radius:6px; font-size:13px }
.reveal-step:hover { background:var(--accent-soft) }
.answer { margin:14px 0; padding:12px; border:1px solid var(--border-soft); background:var(--bg-panel); border-radius:8px }
.answer summary { cursor:pointer; color:var(--accent) }
.lesson-image { margin:20px auto; max-width:620px }
.lesson-image img { max-width:100%; height:auto }
.lesson-image figcaption { color:var(--text-muted); font-size:13px }
[role=alert] { color:var(--warn) }
</style>

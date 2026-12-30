<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { workspaceStore } from '../stores/workspace'
import { tabsStore } from '../stores/tabs'
import { renderMarkdown } from '../utils/markdown'
import type { Catalogue, CourseRequest, Lesson, LessonBlock } from '../../../shared/courses'
import LearningCenter from './LearningCenter.vue'
import LessonChart from './LessonChart.vue'
import { stageBlocks } from '../learning/stageBlocks'
import LessonStage from './LessonStage.vue'
import { flushExercises } from '../learning/exerciseSession'
import type { Exercise } from '../../../shared/courses'

const props = defineProps<{ root: string; courseId?: string; active: boolean }>()
const books = shallowRef<Catalogue>({ installed: [], available: [], errors: [] })
const lesson = shallowRef<Lesson>()
const drawingTrial = import.meta.env.DEV
function locationFor(ex?: Exercise) {
  const book = lesson.value
  if (!drawingTrial || !props.courseId || !ex || !book) return
  return { root: props.root, key: { course: book.course.id, version: book.course.version, chapter: book.chapter.id,
    exercise: ex.id, stage: ex.stage, exerciseRevision: ex.revision, dataDigest: ex.dataDigest } }
}
const error = ref('')
const busy = ref(false)
const page = ref<HTMLElement>()
const folded = ref(false)
const surface = ref<HTMLElement>()
const contents = ref<HTMLElement>()
const contentsButton = ref<HTMLButtonElement>()
const focusButton = ref<HTMLButtonElement>()
const focused = ref(false)
const narrow = ref(false)
const drawer = ref(false)
const showContents = computed(() => narrow.value ? drawer.value : !folded.value)
let sizeObserver: ResizeObserver | undefined

// Keep the same passage near the top when the text reflows. Never write a
// temporary reader size into the workbench's persisted split positions.
async function reflow(change: () => void) {
  const container = page.value
  if (!container) return
  const top = container.getBoundingClientRect().top
  const anchor = Array.from(container.querySelectorAll<HTMLElement>(
    'article > div > *, article > details, article > figure, article > footer'
  )).find(el => el.getBoundingClientRect().bottom > top + 4)
  const offset = anchor ? anchor.getBoundingClientRect().top - top : 0
  const atStart = container.scrollTop < 2
  change()
  await nextTick()
  if (atStart) container.scrollTop = 0
  else if (anchor?.isConnected && props.active) {
    container.scrollTop += anchor.getBoundingClientRect().top - container.getBoundingClientRect().top - offset
  }
}

function toggleFocus() {
  drawer.value = false
  void reflow(() => { focused.value = !focused.value })
  focusButton.value?.focus({ preventScroll: true })
}

function closeDrawer() {
  if (!drawer.value) return
  drawer.value = false
  contentsButton.value?.focus({ preventScroll: true })
}

async function toggleContents() {
  if (!narrow.value) return reflow(() => { folded.value = !folded.value })
  if (drawer.value) return closeDrawer()
  drawer.value = true
  await nextTick()
  contents.value?.querySelector<HTMLElement>('[aria-current]')?.focus()
}

function escape(event: KeyboardEvent) {
  if (!props.active || event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
      document.querySelector('dialog[open], :popover-open') ||
      Array.from(document.querySelectorAll('[role="dialog"]')).some(el => el.getClientRects().length && el.checkVisibility())) return
  if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]')) return
  if (drawer.value) closeDrawer()
  else if (focused.value) toggleFocus()
  else return
  event.preventDefault()
}

onMounted(() => {
  sizeObserver = new ResizeObserver(([entry]) => {
    if (!entry.contentRect.width) return
    narrow.value = entry.contentRect.width <= 650
    if (!narrow.value) closeDrawer()
  })
  sizeObserver.observe(surface.value!)
  window.addEventListener('keydown', escape)
})
onBeforeUnmount(() => {
  sizeObserver?.disconnect()
  window.removeEventListener('keydown', escape)
})

const sections = ref<string[]>([])
const completed = ref<string[]>([])
const review = ref<string[]>([])
const reviewing = computed(() => !!lesson.value && review.value.includes(lesson.value.chapter.id))
const notice = ref('')
const management = ref<HTMLElement>()
const requested = ref<{ id: string; chapter: string; title: string }>()
async function choose(id: string, chapter?: string) {
  const target = books.value.available.find(b => b.id === id)?.chapters.find(ch => ch.id === chapter)
  requested.value = target && { id, chapter: target.id, title: target.title }
  if (!selected.value.includes(id)) selected.value.push(id)
  await nextTick()
  const box = management.value?.querySelector<HTMLInputElement>('input[value="' + id + '"]')
  box?.scrollIntoView({ block: 'center' })
  box?.focus({ preventScroll: true })
}
async function toggleReview() {
  if (!props.courseId || !lesson.value || busy.value) return
  const chapter = lesson.value.chapter.id
  const value = !reviewing.value
  if (await request({ action: 'setReview', id: props.courseId, chapter, value })) {
    review.value = value ? [...review.value, chapter] : review.value.filter(id => id !== chapter)
  }
}
const section = ref('')
const note = ref('')
const example = shallowRef<Extract<LessonBlock, { kind: 'example' }>>()
const fileName = ref('')
const resetId = ref('')
const done = computed(() => !!lesson.value && completed.value.includes(lesson.value.chapter.id))
let jumpedTo: number | undefined
function save(complete?: boolean) {
  if (!props.active || !props.courseId || !lesson.value || closed) return
  const { course, chapter } = lesson.value
  void window.api.courses(props.root, { action: 'save', id: props.courseId, reading: true, complete, progress: {
    chapter: chapter.id, version: course.version, completed: [...completed.value], section: section.value
  } }).catch(e => { error.value = '进度保存失败 · ' + String(e) })
}
function mark() {
  if (!lesson.value) return
  const current = lesson.value.chapter.id
  completed.value = done.value ? completed.value.filter(id => id !== current) : [...completed.value, current]
  save(done.value)
}
function track() {
  const el = page.value
  if (!el || !props.active || !el.clientHeight || busy.value || !props.courseId) return
  if (jumpedTo === el.scrollTop) return
  jumpedTo = undefined
  const top = el.getBoundingClientRect().top + 24
  const n = sectionHeadings().filter(h => h.getBoundingClientRect().top <= top).length
  const next = el.scrollTop <= 2 ? '' : sections.value[n - 1] ?? ''
  if (next !== section.value) { section.value = next; save() }
}
async function resetProgress(id: string) {
  const tab = tabsStore.state.tabs.find(t => t.kind === 'learning' && t.courseId === id)
  if (tab && !await tabsStore.closeTab(tab.id)) return
  resetId.value = ''
  await request({ action: 'reset', id })
  if (!error.value && !closed) await request({ action: 'list' })
}
function showExample(block: Extract<LessonBlock, { kind: 'example' }>) {
  example.value = block
  fileName.value = block.file.split('/').pop()!
  note.value = ''
}
async function extract() {
  if (!example.value || !lesson.value || !props.courseId) return
  const name = fileName.value
  const saved = await request({ action: 'extract', id: props.courseId, chapter: lesson.value.chapter.id,
    file: example.value.file, name, source: example.value.source })
  if (saved && props.active && workspaceStore.workspacePath.value === props.root) {
    example.value = undefined
    note.value = '已复制到 indicators/' + name + '。点文件名查看源码，点旁边的开关启用。'
    if (focused.value) toggleFocus()
    workspaceStore.revealExtractedIndicator(name)
  }
}
function sectionHeadings() {
  return Array.from(page.value?.querySelectorAll<HTMLElement>('article h2, article h3') ?? [])
    .filter(heading => !heading.closest('.stage-body'))
}
function jump(i: number) {
  closeDrawer()
  const target = sectionHeadings()[i]
  const container = page.value
  if (container && target) {
    container.scrollTop += target.getBoundingClientRect().top - container.getBoundingClientRect().top - 12
    jumpedTo = container.scrollTop
    if (section.value !== sections.value[i]) {
      section.value = sections.value[i]
      save()
    }
  }
}
const selected = ref<string[]>([])
const revision = ref(0)
const index = computed(() => lesson.value?.course.chapters.findIndex(c => c.id === lesson.value?.chapter.id) ?? -1)
const installed = computed(() => new Map(books.value.installed.map(book => [book.id, book])))
let generation = 0
let closed = false
onBeforeUnmount(() => { closed = true; generation++ })

async function request(op: CourseRequest) {
  const token = ++generation
  busy.value = true
  error.value = ''
  try {
    if ((op.action === 'read' || op.action === 'remove') && !await flushExercises(op.id)) return false
    if (token !== generation) return false
    const result = await window.api.courses(props.root, op)
    if (token !== generation) return false
    if ('saved' in result) return result.saved
    if ('course' in result && 'blocks' in result) {
      jumpedTo = undefined
      example.value = undefined
      note.value = ''
      const progress = result.course.progress
      completed.value = progress?.completed ?? []
      review.value = progress?.review ?? []
      notice.value = ''
      section.value = progress?.chapter === result.chapter.id ? progress.section : ''
      lesson.value = result
      revision.value++
      await nextTick()
      if (token !== generation) return false
      sections.value = sectionHeadings().map(h => h.innerText)
      if (page.value) page.value.scrollTop = 0
      const offset = sections.value.indexOf(section.value)
      if (offset >= 0) jump(offset)
      else {
        if (section.value) notice.value = '原来的小节已变更，已返回章首。'
        section.value = ''
      }
      if (op.action === 'read') save()
    } else if ('installed' in result) {
      books.value = result
      for (const book of result.installed) {
        void window.api.courses(props.root, { action: 'exerciseSummary', id: book.id }).then(response => {
          if (token !== generation || !('summaries' in response)) return
          book.exercises = response.summaries
          books.value = { ...result }
        }).catch(e => { if (token === generation) error.value = '读取练习摘要失败 · ' + String(e) })
      }
      selected.value = selected.value.filter(id => result.available.some(b => b.id === id) &&
        !result.installed.some(b => b.id === id))
      if (op.action === 'remove' && !installed.value.has(op.id)) {
        const tab = tabsStore.state.tabs.find(t => t.kind === 'learning' && t.courseId === op.id)
        if (tab) tabsStore.closeTab(tab.id)
      }
    }
  } catch (e) {
    if (token === generation) error.value = String(e)
  } finally {
    if (token === generation) busy.value = false
  }
  return false
}

function read(chapter?: string) {
  closeDrawer()
  if (!props.courseId) void request({ action: 'previewChapter', chapter })
  else void request({ action: 'read', id: props.courseId, chapter })
}
watch(() => props.active, active => {
  if (!active) drawer.value = false
  if (!active) return
  const target = tabsStore.takeLearningTarget(props.courseId ?? '')
  if (!props.courseId && target && lesson.value) {
    if (window.confirm('退出本地预览并返回学习中心？预览中的临时标注将清空。')) leavePreview()
    return
  }
  if (target && props.courseId && target !== lesson.value?.chapter.id) read(target)
  else if (!busy.value && !props.courseId && !lesson.value) void request({ action: 'list' })
  else if (!busy.value && !lesson.value) read()
  else if (!busy.value) save()
}, { immediate: true })

function leavePreview() {
  focused.value = drawer.value = false
  lesson.value = undefined
  void request({ action: 'list' })
}

async function add() {
  const target = requested.value
  const failures: string[] = []
  for (const id of [...selected.value]) {
    await request({ action: 'add', id })
    if (error.value) failures.push(id + ' · ' + error.value)
    if (closed || tabsStore.state.workspacePath !== props.root) return
  }
  error.value = failures.join('\n')
  if (target && !failures.length && props.active) {
    const book = installed.value.get(target.id)
    if (book) tabsStore.openLearning(undefined, book, target.chapter)
  }
  requested.value = undefined
}
</script>

<template>
  <section ref="surface" class="learning" :class="{ focused: focused && active }">
    <div v-if="!courseId && !lesson" class="library">
      <header>
        <h1>学习中心</h1>
        <button :disabled="busy" @click="request({ action: 'preview' })">预览本地教材</button>
        <button :disabled="busy" @click="request({ action: 'list' })">刷新</button>
      </header>
      <p class="muted">教材在本地打开，无需行情连接或 Python 环境。</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-for="issue in books.errors" :key="issue" role="alert">{{ issue }}</p>
      <LearningCenter v-if="!busy || books.available.length || books.installed.length" :books="books" :busy="busy" @choose="choose" />
      <h2>教材管理 · 当前工作区</h2>
      <p v-if="!books.installed.length" class="muted">{{ busy ? '正在读取教材…' : '还没有教材。选择下方的内置教材，添加后即可阅读。' }}</p>
      <div v-for="book in books.installed" :key="book.id" class="book">
        <div><strong>{{ book.title }}<span v-if="book.id === 'candlestick-basics'" class="legacy">旧版综合教程</span></strong><p>已完成 {{ book.progress?.completed.length ?? 0 }} / {{ book.chapters.length }} 章 · v{{ book.version }}</p>
          <p v-if="book.progress">上次阅读 · {{ book.chapters.find(ch => ch.id === book.progress?.chapter)?.title }}</p></div>
        <button class="primary" @click="tabsStore.openLearning(undefined, book)">{{ book.progress ? '继续学习' : '打开教材' }}</button>
        <button v-if="book.progress" :disabled="busy" @click="resetId = book.id">重置进度</button>
        <div v-if="resetId === book.id" class="confirm">
          重置阅读位置、访问、完成和复习记录并关闭阅读页？教材文件和个人练习仍保留。
          <button @click="resetId = ''">取消</button>
          <button :disabled="busy" @click="resetProgress(book.id)">确认重置</button>
        </div>
        <button :disabled="busy" @click="request({ action: 'remove', id: book.id })">移除副本</button>
      </div>
      <h2>内置教材</h2>
      <div ref="management">
        <label v-for="book in books.available" :key="book.id" class="book">
          <input v-model="selected" @change="requested = undefined" type="checkbox" :value="book.id" :disabled="busy || installed.has(book.id)" />
          <div><strong>{{ book.title }}<span v-if="book.id === 'candlestick-basics'" class="legacy">旧版综合教程</span></strong><p>v{{ book.version }} · {{ book.description }}</p></div>
          <span v-if="installed.has(book.id)" class="muted">
            {{ installed.get(book.id)?.version === book.version ? '已添加' : '已有不同版本，保留原副本' }}
          </span>
        </label>
      </div>
      <button class="primary" :disabled="busy || !selected.length" @click="add">添加到工作区</button>
      <p v-if="requested && selected.includes(requested.id)" class="muted">添加后打开「{{ requested.title }}」</p>
    </div>
    <template v-else>
      <header class="tools">
        <button ref="contentsButton" :aria-expanded="showContents" @click="toggleContents">目录</button>
        <strong><small v-if="focused">{{ lesson?.course.title }}</small>{{ courseId ? '' : '只读预览 · ' }}{{ lesson?.chapter?.title }}</strong>
        <button v-if="lesson" ref="focusButton" class="focus-toggle" :aria-pressed="focused" @click="toggleFocus">{{ focused ? '退出专注' : '专注阅读' }}</button>
        <button v-if="courseId && lesson" :disabled="busy" @click="mark">{{ done ? '取消完成' : '标记本章完成' }}</button>
        <button v-if="courseId && lesson" :disabled="busy" :aria-pressed="reviewing" @click="toggleReview">{{ reviewing ? '取消复习' : '加入复习' }}</button>
        <button :disabled="busy" @click="read(lesson?.chapter.id)">重载本章</button>
        <button v-if="courseId" @click="tabsStore.openLearning()">学习中心</button>
        <button v-else @click="leavePreview">退出预览</button>
      </header>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="notice" role="status">{{ notice }}</p>
      <div v-if="lesson" class="reader">
        <button v-if="drawer" class="shade" aria-label="关闭目录" @click="closeDrawer" />
        <nav v-show="showContents" ref="contents" :class="{ drawer }" aria-label="章节">
          <b>{{ lesson.course.title }}</b>
          <template v-for="(ch, i) in lesson.course.chapters" :key="ch.id">
            <button :aria-current="ch.id === lesson.chapter.id ? 'page' : undefined"
              @click="read(ch.id)">{{ completed.includes(ch.id) ? '✓' : i + 1 }} · {{ ch.title }}{{ review.includes(ch.id) ? ' · 待复习' : '' }}</button>
            <template v-if="ch.id === lesson.chapter.id">
              <button v-for="(title, n) in sections" :key="n" class="section-link"
                @click="jump(n)">{{ title }}</button>
            </template>
          </template>
        </nav>
        <div ref="page" class="reading" :inert="drawer || busy" @scroll.passive="track">
          <article :key="revision">
            <template v-for="({ block, after }, i) in stageBlocks(lesson.blocks)" :key="i">
              <LessonStage v-if="block.kind === 'entry' || (block.kind === 'chart' && (block.chart.exercise?.next || block.chart.exercise?.reference))"
                :block="block" :after="after" :root="root" :course="lesson.course.id" :version="lesson.course.version" :chapter="lesson.chapter.id"
                :preview="!courseId" :active="active" />
              <details v-else-if="block.kind === 'chart' && block.reveal" class="answer">
                <summary>展开后续图表 · {{ block.chart.title }}</summary>
                <LessonChart :spec="block.chart" :active="active" :practice="drawingTrial && !!block.chart.exercise" :location="locationFor(block.chart.exercise)" />
              </details>
              <LessonChart v-else-if="block.kind === 'chart'" :spec="block.chart" :active="active" :practice="drawingTrial && !!block.chart.exercise" :location="locationFor(block.chart.exercise)" />
              <p v-else-if="block.kind === 'error'" role="alert">{{ block.message }}</p>
              <details v-else-if="block.kind === 'answer'" class="answer">
                <summary>{{ block.title }}</summary>
                <div v-html="renderMarkdown(block.text, { links: false })" />
              </details>
              <figure v-else-if="block.kind === 'image'" class="lesson-image">
                <img :src="block.src" :alt="block.alt" /><figcaption>{{ block.alt }}</figcaption>
              </figure>
              <button v-else-if="block.kind === 'anchor'" @click="jump(sections.indexOf(block.anchor))">{{ block.title }}</button>
              <details v-else-if="block.kind === 'example'" class="answer">
                <summary>{{ block.title }}</summary>
                <pre><code>{{ block.source }}</code></pre>
                <button v-if="courseId" @click="showExample(block)">提取到个人指标…</button>
                <form v-if="example === block" @submit.prevent="extract">
                  <p>仅复制此文件，不安装依赖。请先核对代码及来源。</p>
                  <label>indicators/<input v-model="fileName" required /></label>
                  <button type="button" @click="example = undefined">取消</button>
                  <button :disabled="busy" class="primary">确认复制</button>
                </form>
                <p v-if="note" role="status">{{ note }}</p>
              </details>
              <div v-else v-html="renderMarkdown(block.text, { links: false })" />
            </template>
            <footer>
              <button v-if="index > 0" @click="read(lesson.course.chapters[index - 1].id)">上一章</button>
              <button v-if="index + 1 < lesson.course.chapters.length" class="primary"
                @click="read(lesson.course.chapters[index + 1].id)">下一章 · {{ lesson.course.chapters[index + 1].title }}</button>
            </footer>
          </article>
        </div>
      </div>
      <p v-else-if="busy" class="muted">正在打开教材…</p>
    </template>
  </section>
</template>

<style scoped>
.legacy { display:inline-block; margin-left:8px; color:var(--text-muted); font-size:12px; font-weight:normal }
.learning { display:flex; flex-direction:column; height:100%; min-width:0; color:var(--text-strong); container-type:inline-size }
.library, article { width:100%; max-width:860px; padding:24px clamp(14px, 4cqw, 38px) 56px; margin:0 auto; box-sizing:border-box }
.library, nav, .reading { overflow:auto; min-height:0 }
header, footer, .book { display:flex; flex-wrap:wrap; align-items:center; gap:10px }
header strong, .book div { flex:1; min-width:120px }
header h1 { margin:0 auto 0 0 }
h2 { margin:30px 0 12px; font-size:15px }
.book { border:1px solid var(--border-soft); background:var(--bg-panel); padding:16px; border-radius:10px; margin-bottom:14px }
.book p, .muted { margin:6px 0 0; font-size:13px; color:var(--text-muted); line-height:1.65 }
button { cursor:pointer; padding:6px 10px; font-size:13px; border:1px solid var(--border-soft); border-radius:6px; background:var(--bg-elevated); color:inherit }
button.primary { background:#126abe; color:white }
button:hover:not(:disabled) { border-color:var(--accent) }
button:disabled { opacity:.5; cursor:default }
.tools { border-bottom:1px solid var(--border-soft); padding:10px 12px }
.reader { flex:1; display:flex; min-height:0; position:relative }
.learning.focused { position:fixed; inset:var(--topbar-h, 36px) 0 0; height:auto; background:var(--bg-app); z-index:100 }
.focused article { max-width:1040px; font-size:16px; line-height:1.9 }
.focused .tools { background:var(--bg-panel) }
.tools small { display:block; font-weight:400; color:var(--text-muted); margin-bottom:2px }
.focus-toggle { color:var(--accent); white-space:nowrap }
.shade { position:absolute; inset:0; background:#0007; border:0; border-radius:0; z-index:2 }
nav.drawer { position:absolute; inset:0 auto 0 0; width:min(85%, 300px); box-sizing:border-box;
  background:var(--bg-panel); box-shadow:6px 0 24px #0003; z-index:3 }
nav { width:174px; padding:18px 12px; border-right:1px solid var(--border-soft); font-size:13px }
nav button { display:block; margin-top:10px; width:100%; text-align:left; border:0; background:none }
nav button.section-link { margin-top:2px; padding-left:20px; color:var(--text-muted); font-size:12px }
nav button[aria-current] { color:var(--accent); background:var(--bg-elevated) }
.reading { flex:1; min-width:0 }
article { font-size:15px; line-height:1.8; overflow-wrap:anywhere; user-select:text }
.lesson-image { margin:20px auto; max-width:620px }
.lesson-image img { display:block; max-width:100%; height:auto; margin:auto }
.lesson-image figcaption { margin-top:6px; font-size:13px; color:var(--text-muted) }
article :deep(.table-wrap) { overflow:auto }
article :deep(table) { border-collapse:collapse; width:100%; font-variant-numeric:tabular-nums }
article :deep(th), article :deep(td) { padding:6px 10px; border:1px solid var(--border-soft); text-align:left }
.answer, .confirm { margin:14px 0; padding:12px 16px; background:var(--bg-panel); border:1px solid var(--border-soft); border-radius:8px }
.answer summary { color:var(--accent); cursor:pointer }
.answer input { color:inherit; background:var(--bg-elevated); border:1px solid var(--border-soft); padding:6px; max-width:100% }
article :deep(h1) { font-size:24px; margin:0 0 16px }
article :deep(h2) { font-size:19px; margin:28px 0 8px }
article :deep(pre) { overflow:auto; background:var(--bg-panel); padding:12px }
article :deep(blockquote) { margin:18px 0; padding:1px 16px; border-left:3px solid var(--accent); background:var(--bg-panel) }
footer { justify-content:space-between; margin-top:28px }
[role=alert] { white-space:pre-wrap; overflow-wrap:anywhere; padding:10px; color:#ec9267 }
@container (max-width:650px) {
  article :deep(th), article :deep(td) { padding:6px 4px }
  article :deep(th) { text-wrap:balance }
  .tools { gap:6px; padding:6px }
  .tools strong { min-width:90px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
  .tools small { overflow:hidden; text-overflow:ellipsis }
  .tools button { padding:5px 7px }
}
</style>

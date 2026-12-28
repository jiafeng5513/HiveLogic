<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { tabsStore } from '../stores/tabs'
import { renderMarkdown } from '../utils/markdown'
import type { Catalogue, CourseRequest, Lesson } from '../../../shared/courses'
import LessonChart from './LessonChart.vue'

const props = defineProps<{ root: string; courseId?: string; active: boolean }>()
const books = shallowRef<Catalogue>({ installed: [], available: [], errors: [] })
const lesson = shallowRef<Lesson>()
const error = ref('')
const busy = ref(false)
const page = ref<HTMLElement>()
const folded = ref(false)
const sections = ref<string[]>([])
function sectionHeadings() {
  return Array.from(page.value?.querySelectorAll<HTMLElement>('article h2, article h3') ?? [])
}
function jump(i: number) {
  const target = sectionHeadings()[i]
  const container = page.value
  if (container && target) {
    container.scrollTop += target.getBoundingClientRect().top - container.getBoundingClientRect().top - 12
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
    const result = await window.api.courses(props.root, op)
    if (token !== generation) return
    if ('blocks' in result) {
      lesson.value = result
      revision.value++
      await nextTick()
      if (token !== generation) return
      sections.value = sectionHeadings().map(h => h.innerText)
      if (page.value) page.value.scrollTop = 0
    } else {
      books.value = result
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
}

function read(chapter?: string) {
  if (!props.courseId) void request({ action: 'previewChapter', chapter })
  else void request({ action: 'read', id: props.courseId, chapter })
}
watch(() => props.active, active => {
  if (!active || busy.value) return
  if (!props.courseId && !lesson.value) void request({ action: 'list' })
  else if (!lesson.value) read()
}, { immediate: true })

function leavePreview() {
  lesson.value = undefined
  void request({ action: 'list' })
}

async function add() {
  const failures: string[] = []
  for (const id of [...selected.value]) {
    await request({ action: 'add', id })
    if (error.value) failures.push(id + ' · ' + error.value)
    if (closed || tabsStore.state.workspacePath !== props.root) return
  }
  error.value = failures.join('\n')
}
</script>

<template>
  <section class="learning">
    <div v-if="!courseId && !lesson" class="library">
      <header>
        <h1>教学</h1>
        <button :disabled="busy" @click="request({ action: 'preview' })">预览本地教材</button>
        <button :disabled="busy" @click="request({ action: 'list' })">刷新</button>
      </header>
      <p class="muted">教材在本地打开，无需行情连接或 Python 环境。</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-for="issue in books.errors" :key="issue" role="alert">{{ issue }}</p>
      <h2>当前工作区</h2>
      <p v-if="!books.installed.length" class="muted">{{ busy ? '正在读取教材…' : '还没有教材。选择下方的内置教材，添加后即可阅读。' }}</p>
      <div v-for="book in books.installed" :key="book.id" class="book">
        <div><strong>{{ book.title }}</strong><p>{{ book.chapters.length }} 章 · v{{ book.version }}</p></div>
        <button class="primary" @click="tabsStore.openLearning(undefined, book)">打开教材</button>
        <button :disabled="busy" @click="request({ action: 'remove', id: book.id })">移除副本</button>
      </div>
      <h2>内置教材</h2>
      <label v-for="book in books.available" :key="book.id" class="book">
        <input v-model="selected" type="checkbox" :value="book.id" :disabled="busy || installed.has(book.id)" />
        <div><strong>{{ book.title }}</strong><p>{{ book.description }}</p></div>
        <span v-if="installed.has(book.id)" class="muted">
          {{ installed.get(book.id)?.version === book.version ? '已添加' : '已有不同版本，保留原副本' }}
        </span>
      </label>
      <button class="primary" :disabled="busy || !selected.length" @click="add">添加到工作区</button>
    </div>
    <template v-else>
      <header class="tools">
        <button :aria-expanded="!folded" @click="folded = !folded">目录</button>
        <strong>{{ courseId ? '' : '只读预览 · ' }}{{ lesson?.chapter?.title }}</strong>
        <button :disabled="busy" @click="read(lesson?.chapter.id)">重载本章</button>
        <button v-if="courseId" @click="tabsStore.openLearning()">教材管理</button>
        <button v-else @click="leavePreview">退出预览</button>
      </header>
      <p v-if="error" role="alert">{{ error }}</p>
      <div v-if="lesson" class="reader">
        <nav v-show="!folded" aria-label="章节">
          <b>{{ lesson.course.title }}</b>
          <template v-for="(ch, i) in lesson.course.chapters" :key="ch.id">
            <button :aria-current="ch.id === lesson.chapter.id ? 'page' : undefined"
              @click="read(ch.id)">{{ i + 1 }} · {{ ch.title }}</button>
            <template v-if="ch.id === lesson.chapter.id">
              <button v-for="(title, n) in sections" :key="n" class="section-link"
                @click="jump(n)">{{ title }}</button>
            </template>
          </template>
        </nav>
        <div ref="page" class="reading">
          <article :key="revision">
            <template v-for="(block, i) in lesson.blocks" :key="i">
              <LessonChart v-if="block.kind === 'chart'" :spec="block.chart" />
              <p v-else-if="block.kind === 'error'" role="alert">{{ block.message }}</p>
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
.reader { flex:1; display:flex; min-height:0 }
nav { width:174px; padding:18px 12px; border-right:1px solid var(--border-soft); font-size:13px }
nav button { display:block; margin-top:10px; width:100%; text-align:left; border:0; background:none }
nav button.section-link { margin-top:2px; padding-left:20px; color:var(--text-muted); font-size:12px }
nav button[aria-current] { color:var(--accent); background:var(--bg-elevated) }
.reading { flex:1; min-width:0 }
article { font-size:15px; line-height:1.8; overflow-wrap:anywhere; user-select:text }
article :deep(h1) { font-size:24px; margin:0 0 16px }
article :deep(h2) { font-size:19px; margin:28px 0 8px }
article :deep(pre) { overflow:auto; background:var(--bg-panel); padding:12px }
article :deep(blockquote) { margin:18px 0; padding:1px 16px; border-left:3px solid var(--accent); background:var(--bg-panel) }
footer { justify-content:space-between; margin-top:28px }
[role=alert] { white-space:pre-wrap; overflow-wrap:anywhere; padding:10px; color:#ec9267 }
@container (max-width:650px) {
  .reader { flex-direction:column }
  nav { width:auto; max-height:132px; padding:6px 12px; border-bottom:1px solid var(--border-soft) }
  nav b, nav button.section-link { display:none }
  nav button { display:inline-block; width:auto; margin:0 }
}
</style>

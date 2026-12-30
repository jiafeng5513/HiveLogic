<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Catalogue, Course } from '../../../shared/courses'
import { chapterState, learningCenter, routeChapters, routes, type Route } from '../../../shared/learningCenter'
import { tabsStore } from '../stores/tabs'

const props = defineProps<{ books: Catalogue; busy: boolean }>()
const emit = defineEmits<{ choose: [id: string, chapter?: string] }>()
const center = computed(() => learningCenter(props.books))
const reviewList = ref<HTMLElement>()
const routeList = ref<HTMLElement>()
const route = ref<Route>('完整学习')
const goals = ['用四价和背景解释形态', '先选锚点，再观察何时需要改判', '把判断写成规则，逐根复查结果']
const groups = computed(() => center.value.main.map((item, i) => ({
  ...item, goal: goals[i], chapters: item.book ? routeChapters(item.book, route.value) : []
})).filter(item => item.chapters.length || (!item.book && Object.hasOwn(routes[route.value], item.id))))
const suggested = computed(() => center.value.recent ?? center.value.next)
const target = computed(() => {
  const book = suggested.value
  return book?.chapters.find(ch => center.value.recent ? ch.id === book.progress?.chapter : !book.progress?.completed.includes(ch.id))
})
function revisit() {
  if (center.value.reviews.length) reviewList.value?.scrollIntoView()
  else {
    route.value = '完整学习'
    routeList.value?.scrollIntoView()
  }
}
function open(book: Course, chapter?: string) {
  if (props.books.installed.some(b => b.id === book.id)) tabsStore.openLearning(undefined, book, chapter)
  else emit('choose', book.id, chapter)
}
function record(book: Course, id: string) {
  return book.exercises?.find(s => s.chapter === id)
}
</script>

<template>
  <section class="center" aria-label="学习概览">
    <div class="overall">
      <strong>{{ center.partial ? '已知进度' : '三册总进度' }}</strong>
      <progress :max="center.total || 1" :value="center.completed" aria-label="已完成章节" />
      <b>{{ center.completed }} / {{ center.total }} 章</b>
    </div>
    <p v-if="center.partial">部分主线教材清单不可用，仅统计可读取的章节。</p>
    <div v-if="suggested && target" class="resume">
      <div>
        <small>{{ center.recent ? '最近阅读' : '建议起点' }} · {{ suggested.title }}</small>
        <strong>{{ target.title }}</strong>
        <p v-if="center.recent?.progress?.section">{{ center.recent.progress.section }}</p>
      </div>
      <button class="primary" :disabled="busy" @click="open(suggested, target.id)">{{
        center.recent ? '继续学习' : books.installed.includes(suggested) ? '开始学习' : '选择教材'
      }}</button>
    </div>
    <div v-if="center.finished" class="complete">三册已完成
      <button @click="revisit()">回顾与复习</button>
    </div>
    <h2 ref="routeList">学习路线</h2>
    <div class="routes" aria-label="选择学习路线">
      <button v-for="(_, name) in routes" :key="name" :aria-pressed="route === name" @click="route = name">{{ name }}</button>
    </div>
    <p v-if="!groups.length">当前版本缺少这条路线的章节，请核对教材版本。</p>
    <template v-for="group in groups" :key="group.id">
      <details v-if="group.book" :key="route + group.id" class="volume" :open="route !== '完整学习' || center.finished">
        <summary>
          <strong>{{ group.book.title }}</strong>
          <span>{{ group.installed ? (group.book.progress?.completed.length ?? 0) + ' / ' + group.book.chapters.length + ' 章' : '未添加' }}</span>
          <p>{{ group.goal }} · {{ group.installed ? '工作区' : '内置' }} v{{ group.book.version }}
            <template v-if="group.template && group.template.version !== group.book.version"> · 内置 v{{ group.template.version }}，保留工作区副本</template>
          </p>
        </summary>
        <button v-if="!group.installed" :disabled="busy" @click="emit('choose', group.id)">选择此册，添加后阅读</button>
        <button v-for="chapter in group.chapters" :key="chapter.id" class="chapter" :disabled="busy"
          :data-chapter="group.id + '/' + chapter.id" @click="open(group.book, chapter.id)">
          <span>{{ group.book.chapters.indexOf(chapter) + 1 }} · {{ chapter.title }}</span>
          <small v-if="group.book.progress?.review?.includes(chapter.id)" class="flag">待复习</small>
          <small v-if="record(group.book, chapter.id)" :title="record(group.book, chapter.id)?.updatedAt">
            {{ record(group.book, chapter.id)?.compatible ? '有练习' : '练习不兼容' }}
          </small>
          <small>{{ group.installed ? chapterState(group.book, chapter) : '选择此册' }}</small>
        </button>
      </details>
      <p v-else role="alert">{{ group.id }} · 清单不可用</p>
    </template>
    <section ref="reviewList" class="reviews">
      <h2>待复习 · {{ center.reviews.length }}</h2>
      <p v-if="!center.reviews.length">在阅读页点击「加入复习」，即可从这里返回。</p>
      <button class="chapter" v-for="{ book, chapter } in center.reviews" :key="book.id + '/' + chapter.id"
        @click="open(book, chapter.id)"><span>{{ chapter.title }}</span><small>{{ book.title }}</small></button>
    </section>
    <template v-if="center.other.length">
      <h2>我的其他教材</h2>
      <button v-for="book in center.other" :key="book.id" class="chapter" @click="open(book)">
        <span>{{ book.title }}</span><small>{{ book.id }} · v{{ book.version }}</small>
      </button>
    </template>
    <template v-if="center.legacy">
      <h2>历史教材</h2>
      <button class="chapter" @click="open(center.legacy)"><span>{{ center.legacy.title }}</span><small>旧版综合教程 · 不计入三册进度</small></button>
    </template>
  </section>
</template>

<style scoped>
.center { line-height:1.55; overflow-wrap:anywhere }
.overall,.resume,.routes,.chapter,.complete { display:flex; align-items:center; flex-wrap:wrap; gap:8px 12px }
.overall { margin-top:22px; font-size:14px }
progress { flex:1; min-width:65px; height:8px; accent-color:var(--accent) }
.resume { padding:18px; margin:14px 0; border-radius:10px; background:var(--accent-soft); border-left:3px solid var(--accent) }
.resume div,.chapter span { flex:1; min-width:130px }
.resume strong { display:block; font-size:18px; margin-top:4px }
h2 { font-size:16px; margin:24px 0 10px }
small,p,summary span { color:var(--text-muted); font-size:12px; margin:4px 0 }
.routes { margin-bottom:12px; gap:6px }
button { cursor:pointer; color:inherit; background:var(--bg-elevated); border:1px solid var(--border-soft); border-radius:6px; padding:7px 11px; font-size:13px }
button[aria-pressed=true] { color:var(--accent); background:var(--accent-soft); border-color:var(--accent) }
.primary { background:#126abe; color:white }
.volume { border:1px solid var(--border-soft); border-radius:9px; margin-bottom:9px; padding:0 14px; background:var(--bg-panel) }
.volume[open] { padding-bottom:10px }
summary { padding:12px 0; cursor:pointer; font-size:14px }
summary span { margin-left:10px; white-space:nowrap }
summary p { margin:4px 0 0 16px }
.chapter { width:100%; text-align:left; background:transparent; border:0; border-bottom:1px solid var(--border-soft); border-radius:0 }
button:hover:not(:disabled),summary:hover { color:var(--accent) }
.chapter:hover { background:var(--bg-elevated) }
.flag { color:var(--warn) }
</style>

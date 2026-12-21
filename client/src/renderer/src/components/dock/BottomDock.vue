<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { studyRequest, activeSource, sourceKey, returnToSource, type StudySource, type StudyInputs } from '../../stores/study'
import { tabsStore } from '../../stores/tabs'
import { workspaceStore } from '../../stores/workspace'
import StudyPanel from '../StudyPanel.vue'

const host = ref<HTMLElement>()
type Item = {
  id: number
  source: StudySource
  pinned: boolean
  archived: boolean
  ready: boolean
  inputs?: StudyInputs
}
let serial = 0
const items = ref<Item[]>([])
const revision = ref(0)
const last = new Map<string, number>()
const source = computed(activeSource)
const key = computed(() => source.value ? sourceKey(source.value) : '')
const visible = computed(() => items.value.filter(i => i.pinned || i.archived || sourceKey(i.source) === key.value))
const selected = ref<number>()
const current = computed(() => visible.value.find(i => i.id === selected.value))
const opened = computed(() => !!current.value)
const notice = ref('')

function select(item?: Item) {
  selected.value = item?.id
  if (item) last.set(key.value, item.id)
  if (!item || collapsed.value) restore()
}
function follow() {
  const list = visible.value
  select(list.find(i => i.id === last.get(key.value))
    ?? list.find(i => !i.pinned && !i.archived) ?? list.at(-1))
}
function working(k: string) {
  return items.value.find(i => !i.pinned && !i.archived && sourceKey(i.source) === k)
}
function pin(item: Item) {
  if (item.pinned && !tabsStore.chartTabs.value.some(t => t.id === item.source.tabId)) {
    reveal(item)
  }
  if (item.pinned) item.archived = !!working(sourceKey(item.source))
  item.pinned = !item.pinned
  if (!item.pinned && !item.archived && sourceKey(item.source) !== key.value) follow()
}
function reveal(item: Item) {
  restore()
  if (sourceKey(item.source) !== key.value) item.source = returnToSource(item.source)
  select(item)
}
const mode = ref<'normal' | 'collapsed' | 'maximized'>('normal')
const collapsed = computed(() => mode.value === 'collapsed')
const maximized = computed(() => mode.value === 'maximized')
const available = ref(0)
const preferred = ref<number>()
const upper = computed(() => Math.max(0, available.value - Math.min(210, available.value * 0.45)))
const lower = computed(() => Math.min(210, upper.value))
function clamp(value: number) {
  return Math.round(Math.max(lower.value, Math.min(upper.value, value)))
}
const height = computed(() => clamp(preferred.value ?? Math.max(350, available.value * 0.46)))
let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(([entry]) => { available.value = entry.contentRect.height })
  observer.observe(host.value!)
})
onBeforeUnmount(() => observer?.disconnect())

// Keep the document at its normal dimensions behind the maximized panel.
function restore() {
  mode.value = 'normal'
}
function toggleMax() {
  mode.value = maximized.value ? 'normal' : 'maximized'
}
function close() {
  for (const [k, id] of last) {
    if (id === selected.value) last.delete(k)
  }
  items.value = items.value.filter(i => i.id !== selected.value)
  follow()
}
// A single IPC subscription serves all mounted reports, including hidden charts.
watch(() => items.value.length > 0, (retained, _, cleanup) => {
  if (!retained) return
  cleanup(window.api.onIndicatorFileChanged(({ event, path }) => {
    if (event === 'source' || path.endsWith('breakout.py')) revision.value++
  }))
})
watch(studyRequest, () => {
  const src = activeSource()
  if (!src) {
    notice.value = '请先打开一张现货图表'
    return
  }
  notice.value = ''
  let item = working(sourceKey(src))
  if (!item) {
    const inputs = current.value && sourceKey(current.value.source) === sourceKey(src)
      ? current.value.inputs : undefined
    item = { id: ++serial, source: src, pinned: false, archived: false, ready: false, inputs }
    items.value.push(item)
  }
  select(item)
})
watch(selected, () => {
  host.value?.querySelector('.chosen')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}, { flush: 'post' })
watch(key, () => {
  notice.value = ''
  follow()
})
watch(() => tabsStore.chartTabs.value.map(t => t.id), ids => {
  items.value = items.value.filter(i => i.pinned || i.archived || ids.includes(i.source.tabId))
  if (!current.value) follow()
})
watch(workspaceStore.workspacePath, () => {
  items.value = []
  last.clear()
  notice.value = ''
  select()
  preferred.value = undefined
})

let drag: { id: number; y: number; height: number } | undefined
function stopDrag() {
  drag = undefined
}
function begin(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary) return
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
  drag = { id: event.pointerId, y: event.clientY, height: height.value }
}
function move(event: PointerEvent) {
  if (drag?.id === event.pointerId) preferred.value = clamp(drag.height + drag.y - event.clientY)
}
function adjust(event: KeyboardEvent) {
  const sizes: Record<string, number> = {
    ArrowUp: height.value + 20, ArrowDown: height.value - 20, Home: lower.value, End: upper.value
  }
  if (!Object.hasOwn(sizes, event.key)) return
  event.stopPropagation()
  event.preventDefault()
  preferred.value = clamp(sizes[event.key])
}
</script>

<template>
  <div ref="host" class="center-content">
    <div class="document" :inert="maximized">
      <slot />
    </div>
    <div v-if="notice" role="status">{{ notice }}</div>
    <div v-show="opened" class="reserve" :style="{ height: collapsed ? '32px' : height + 'px' }">
      <section class="bottom" :class="{ maximized }" aria-label="底部面板">
        <div v-if="mode === 'normal'" class="handle" role="separator" tabindex="0"
          aria-label="调整底部面板高度" aria-orientation="horizontal"
          :aria-valuemin="Math.round(lower)" :aria-valuemax="Math.round(upper)" :aria-valuenow="height"
          @pointerdown="begin" @pointermove="move" @lostpointercapture="stopDrag"
          @keydown="adjust" />
        <div class="bar">
          <div class="tabs">
            <button v-for="item in visible" :key="item.id" class="tab"
              :class="{ chosen: current === item }" :aria-pressed="current === item"
              aria-controls="study-body" @click="select(item)" @dblclick="toggleMax">
              {{ item.pinned ? '已固定 · ' : item.archived ? '只读 · ' : '' }}突破回测 #{{ item.id }}
              · {{ item.source.exchange }} {{ item.source.product }} {{ item.source.symbol }} {{ item.source.timeframe }}
            </button>
          </div>
          <div class="space" title="双击最大化或还原" @dblclick="toggleMax" />
          <button v-if="current?.pinned && sourceKey(current.source) === key" class="pin"
            title="打开来源图格的活动报告，保留固定结果" @click="studyRequest++">
            {{ working(key) ? '查看活动报告' : '新建回测' }}
          </button>
          <button v-if="current" class="pin" :disabled="!current.ready"
            title="固定结果只在本次会话内保留" @click="pin(current)">
            {{ current.pinned ? '取消固定' : '固定' }}
          </button>
          <button :title="collapsed ? '展开底部面板' : '折叠底部面板'" :aria-expanded="!collapsed"
            @click="mode = collapsed ? 'normal' : 'collapsed'">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path :d="collapsed ? 'M3 10l5-5 5 5' : 'M3 6l5 5 5-5'" /></svg>
          </button>
          <button :title="maximized ? '还原面板' : '最大化面板'" @click="toggleMax">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path :d="maximized ? 'M5 1v4H1m10-4v4h4M1 11h4v4m6 0v-4h4' : 'M2 6V2h4m4 0h4v4M2 10v4h4m4 0h4v-4'" />
            </svg>
          </button>
          <button title="关闭回测" @click="close">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" /></svg>
          </button>
        </div>
        <div v-show="!collapsed" id="study-body">
          <StudyPanel v-for="item in items" :key="item.id" v-show="current === item"
            :active="current === item && sourceKey(item.source) === key"
            :source="item.source" :revision="revision" :initial="item.inputs" @inputs="item.inputs = $event"
            :frozen="item.pinned || item.archived"
            @ready="item.ready = $event" @reveal-chart="reveal(item)" />
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.center-content, .bottom { display: flex; flex-direction: column; min-height: 0 }
.center-content { position: relative; flex: 1; overflow: hidden }
.document { display: flex; flex-direction: column; flex: 1; min-height: 0; isolation: isolate }
.document[inert] { visibility: hidden }
.reserve { flex: none; max-height: 100% }
.bottom { height: 100%; position: relative; background: var(--bg-panel); color: var(--text-muted) }
.maximized { position: absolute; inset: 0; z-index: 1 }
.handle { position: absolute; top: -3px; height: 7px; width: 100%; cursor: ns-resize; touch-action: none; z-index: 1 }
.handle:hover, .handle:focus-visible, .handle:active { background: linear-gradient(transparent 2px, var(--accent) 2px 5px, transparent 5px) }
.bar { display: flex; align-items: center; flex: 0 0 32px; box-sizing: border-box; border-block: 1px solid var(--border-soft); padding-right: 5px; user-select: none }
.space { flex: 1; height: 100% }
button { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 24px; border: 0; border-radius: 4px; padding: 0; color: inherit; background: transparent; cursor: pointer }
button:hover { color: var(--text-strong); background: var(--bg-hover) }
svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round }
.tabs { display: flex; overflow-x: auto; min-width: 0; height: 100%; scrollbar-width: thin }
.bar > button { flex: none }
.pin { width: auto; padding-inline: 6px; font-size: 12px }
.pin:disabled { opacity: .45; cursor: default }
.tab { flex: none; white-space: nowrap; height: 100%; width: auto; gap: 6px; padding: 0 12px; border-radius: 0; font-family: inherit; font-size: 12px; font-weight: 600; color: inherit }
.chosen { color: var(--text-strong); box-shadow: inset 0 -2px var(--accent) }
.tab svg { color: var(--accent) }
#study-body { flex: 1; min-height: 0 }
</style>

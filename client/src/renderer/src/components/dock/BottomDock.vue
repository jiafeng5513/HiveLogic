<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onEditorSave } from '../../stores/editorDocuments'
import { readScript, rememberScript } from '../../stores/scriptSettings'
import { requestStudy, studyRequest, activeSource, sourceKey, returnToSource, type StudySource, type StudyInputs } from '../../stores/study'
import { tabsStore } from '../../stores/tabs'
import { workspaceStore } from '../../stores/workspace'
import { dockLayout, initialZone, recordMove } from '../../stores/dockLayout'
import { requestWorkspaceUiPersist } from '../../utils/workspaceUiPersist'
import MoveMenu from './MoveMenu.vue'
import { editorExpanded, activeDocument, activateDocument, documents, removeDocument, bottomLogs, showLogs,
  resetPlacement, startTransfer, vOutlet, previews, editors } from './placement'
import StudyPanel from '../StudyPanel.vue'

const host = ref<HTMLElement>()
type Item = {
  id: number
  strategy: string
  revision: number
  source: StudySource
  pinned: boolean
  archived: boolean
  ready: boolean
  configureOnly?: boolean
  inputs?: StudyInputs
}
let serial = 0
const items = ref<Item[]>([])
function studyScope(s: StudySource) {
  return JSON.stringify([s.tabId, s.cell, s.exchange, s.product, s.symbol, s.timeframe])
}
function remember(item: Item, inputs: StudyInputs) {
  if (item.source.workspace === workspaceStore.workspacePath.value)
    rememberScript('strategies/' + item.strategy, studyScope(item.source), inputs)
}
const last = new Map<string, number>()
const source = computed(activeSource)
const key = computed(() => source.value ? sourceKey(source.value) : '')
const docId = (item: Item) => 'study:' + item.id
const inMain = (item: Item) => documents.has(docId(item))
const mainReport = computed(() => items.value.find(i => activeDocument.value === docId(i)))
const visible = computed(() => items.value.filter(i => !inMain(i) &&
  (i.pinned || i.archived || (!activeDocument.value && sourceKey(i.source) === key.value))))
const review = ref<number>()
function moveToMain(item: Item, manual = true) {
  const id = docId(item)
  const s = item.source
  documents.set(id, {
    id, home: 'bottom',
    get title() {
      return (item.pinned ? '已固定 · ' : item.archived ? '只读 · ' : '') +
        item.strategy + ' #' + item.id + ' · ' + [s.exchange, s.product, s.symbol, s.timeframe].join(' ')
    },
    restore() {
      removeDocument(id)
      recordMove('study', 'bottom')
      reveal(item)
      void nextTick(() => host.value?.querySelector<HTMLElement>('.chosen')?.focus())
    },
    close() {
      removeDocument(id)
      closeItem(item.id)
    }
  })
  if (manual) recordMove('study', 'main')
  maximized.value = false
  activateDocument(id)
  follow()
}
const selected = ref<number>()
const current = computed(() => showLogs.value ? undefined : visible.value.find(i => i.id === selected.value))
const opened = computed(() => !!current.value || !!bottomLogs.value)
const notice = ref('')
const markdown = computed(() => /\.md$/i.test(activeDocument.value))
const preview = computed(() => markdown.value && (previews.get(activeDocument.value) ?? true))

function select(item?: Item) {
  review.value = undefined
  showLogs.value = !item && !!bottomLogs.value
  selected.value = item?.id
  if (item && !activeDocument.value) last.set(key.value, item.id)
  if (!item) maximized.value = false
}
function follow() {
  const list = visible.value
  select(list.find(i => i.id === last.get(key.value))
    ?? list.find(i => !i.pinned && !i.archived) ?? list.at(-1))
}
function working(k: string, strategy: string) {
  return items.value.find(i => !i.pinned && !i.archived && i.strategy === strategy && sourceKey(i.source) === k)
}
function pin(item: Item) {
  if (item.pinned && !tabsStore.chartTabs.value.some(t => t.id === item.source.tabId)) {
    reveal(item)
  }
  if (item.pinned) item.archived = !!working(sourceKey(item.source), item.strategy)
  item.pinned = !item.pinned
  if (!item.pinned && !item.archived && sourceKey(item.source) !== key.value) follow()
}
function reveal(item: Item) {
  restore()
  activateDocument('')
  if (sourceKey(item.source) !== key.value) item.source = returnToSource(item.source)
  if (inMain(item)) review.value = item.id
  else select(item)
}
const maximized = ref(false)
const collapsed = computed(() => dockLayout.collapsed && !maximized.value)
const available = ref(0)
function resizePanel(value: number) {
  dockLayout.height = clamp(value)
  requestWorkspaceUiPersist()
}
const upper = computed(() => Math.max(0, available.value - Math.min(210, available.value * 0.45)))
const lower = computed(() => Math.min(210, upper.value))
function clamp(value: number) {
  return Math.round(Math.max(lower.value, Math.min(upper.value, value)))
}
const height = computed(() => clamp(dockLayout.height ?? Math.max(350, available.value * 0.46)))
let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(([entry]) => { available.value = entry.contentRect.height })
  observer.observe(host.value!)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  resetPlacement()
})

// Keep the document at its normal dimensions behind the maximized panel.
function restore() {
  maximized.value = false
  if (dockLayout.collapsed) toggleCollapse()
}
function toggleMax() {
  maximized.value = !maximized.value
}
function toggleCollapse() {
  const next = !collapsed.value
  maximized.value = false
  dockLayout.collapsed = next
  requestWorkspaceUiPersist()
}
function closeItem(itemId: number) {
  for (const [k, id] of last) {
    if (id === itemId) last.delete(k)
  }
  items.value = items.value.filter(i => i.id !== itemId)
  follow()
}
// A single IPC subscription serves all mounted reports, including hidden charts.
watch(() => items.value.length > 0, (retained, _, cleanup) => {
  if (!retained) return
  function sourceSaved(path: string, tree = false) {
    const normalized = path.replaceAll('\\', '/')
    for (const item of items.value) {
      const root = item.source.workspace.replaceAll('\\', '/').replace(/\/$/, '') + '/'
      if (!normalized.startsWith(root)) continue
      const relative = normalized.slice(root.length)
      const strategy = 'strategies/' + item.strategy
      if (relative === 'library' || relative.startsWith('library/') || relative === strategy ||
          (tree && strategy.startsWith(relative + '/')))
        item.revision++
    }
  }
  cleanup(onEditorSave(sourceSaved))
  cleanup(window.api.onIndicatorFileChanged(({ event, path }) => {
    sourceSaved(path, event === 'tree')
  }))
})
watch(studyRequest, request => {
  if (!request) return
  const { strategy } = request
  const src = activeSource()
  if (!src) {
    notice.value = '请先打开一张现货图表'
    return
  }
  notice.value = ''
  let item = working(sourceKey(src), strategy)
  if (!item) {
    const inputs = readScript<StudyInputs>('strategies/' + strategy, studyScope(src))
    item = { id: ++serial, strategy, revision: 0, source: src, pinned: false, archived: false, ready: false, inputs, configureOnly: request.configureOnly }
    items.value.push(item)
    if (initialZone('study') === 'main') {
      moveToMain(items.value[items.value.length - 1], false)
      return
    }
  }
  if (inMain(item)) activateDocument(docId(item))
  else {
    activateDocument('')
    if (collapsed.value) restore()
    select(item)
  }
})
watch(showLogs, shown => {
  if (shown) {
    if (activeDocument.value) review.value = undefined
    maximized.value = false
  } else if (!current.value) follow()
})
watch(bottomLogs, logs => { if (!logs) follow() })
watch(activeDocument, id => {
  maximized.value = false
  requestWorkspaceUiPersist()
  if (id) review.value = undefined
  if (!showLogs.value && !review.value) follow()
})
watch(() => tabsStore.state.activeTabId, () => {
  if (activeDocument.value) activateDocument('')
})
watch(selected, () => {
  host.value?.querySelector('.chosen')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}, { flush: 'post' })
watch(key, () => {
  notice.value = ''
  const inspecting = items.value.find(i => i.id === review.value)
  if (inspecting && sourceKey(inspecting.source) === key.value) return
  if (showLogs.value && !last.has(key.value)) {
    review.value = undefined
    return
  }
  follow()
})
watch(() => tabsStore.chartTabs.value.map(t => t.id), ids => {
  items.value = items.value.filter(i => inMain(i) || i.pinned || i.archived || ids.includes(i.source.tabId))
  if (!current.value && !review.value && !showLogs.value) follow()
})
watch(workspaceStore.workspacePath, () => {
  resetPlacement()
  stopDrag()
  items.value = []
  last.clear()
  notice.value = ''
  select()
  maximized.value = false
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
  if (drag?.id === event.pointerId) resizePanel(drag.height + drag.y - event.clientY)
}
function adjust(event: KeyboardEvent) {
  const sizes: Record<string, number> = {
    ArrowUp: height.value + 20, ArrowDown: height.value - 20, Home: lower.value, End: upper.value
  }
  if (!Object.hasOwn(sizes, event.key)) return
  event.stopPropagation()
  event.preventDefault()
  resizePanel(sizes[event.key])
}
</script>

<template>
  <div ref="host" class="center-content">
    <div class="document" :inert="maximized">
      <div v-show="!activeDocument" class="chart-stage"><slot /></div>
      <div id="report-main" class="main-surface" tabindex="-1" :hidden="!mainReport">
        <div v-if="mainReport" class="main-tools">
          <button class="pin" @click="documents.get(docId(mainReport))?.restore()">移至底部</button>
          <button class="pin" :disabled="!mainReport.ready" @click="pin(mainReport)">
            {{ mainReport.pinned ? '取消固定' : '固定' }}
          </button>
        </div>
      </div>
      <div v-if="!editorExpanded && activeDocument && !mainReport" :key="activeDocument" class="main-surface" tabindex="-1">
        <div class="main-tools">
          <span class="file-path" :title="activeDocument.slice(5)">{{ activeDocument.slice(5) }}</span>
          <button v-if="markdown" class="pin" @click="previews.set(activeDocument, !preview)">
            {{ preview ? '源码' : '预览' }}
          </button>
          <button v-if="!preview" class="pin" @click="editors.get(activeDocument)?.triggerFind()">搜索</button>
          <button class="pin" @click="documents.get(activeDocument)?.restore()">移至右栏</button>
        </div>
        <div v-outlet="activeDocument" class="editor-slot" />
      </div>
    </div>
    <div v-if="notice" role="status">{{ notice }}</div>
    <div v-show="opened" class="reserve" :style="{ height: collapsed ? '32px' : height + 'px' }">
      <section class="bottom" :class="{ maximized }" aria-label="底部面板">
        <div v-if="!collapsed && !maximized" class="handle" role="separator" tabindex="0"
          aria-label="调整底部面板高度" aria-orientation="horizontal"
          :aria-valuemin="Math.round(lower)" :aria-valuemax="Math.round(upper)" :aria-valuenow="height"
          @pointerdown="begin" @pointermove="move" @lostpointercapture="stopDrag"
          @keydown="adjust" />
        <div class="bar">
          <div class="tabs">
            <button v-for="item in visible" :key="item.id" class="tab"
              :class="{ chosen: current === item }" :aria-pressed="current === item"
              draggable="true" @dragstart="startTransfer($event, 'main', () => moveToMain(item))"
              aria-controls="study-body" @click="select(item); if (collapsed) restore()" @dblclick="toggleMax">
              {{ item.pinned ? '已固定 · ' : item.archived ? '只读 · ' : '' }}{{ item.strategy }} #{{ item.id }}
              · {{ item.source.exchange }} {{ item.source.product }} {{ item.source.symbol }} {{ item.source.timeframe }}
            </button>
            <button v-if="bottomLogs" class="tab" :class="{ chosen: showLogs }" draggable="true"
              @dragstart="startTransfer($event, 'right', bottomLogs.restore)"
              @click="review = undefined; showLogs = true; restore()">日志</button>
          </div>
          <div class="space" title="双击最大化或还原" @dblclick="toggleMax" />
          <button v-if="current?.pinned && sourceKey(current.source) === key" class="pin"
            title="打开来源图格的活动报告，保留固定结果" @click="requestStudy(current.strategy)">
            {{ working(key, current.strategy) ? '查看活动报告' : '新建回测' }}
          </button>
          <button v-if="current" class="pin" :disabled="!current.ready"
            title="固定结果只在本次会话内保留" @click="pin(current)">
            {{ current.pinned ? '取消固定' : '固定' }}
          </button>
          <MoveMenu v-if="current" to="main" @move="moveToMain(current)" />
          <MoveMenu v-else-if="bottomLogs" to="right" @move="bottomLogs.restore()" />
          <button :title="collapsed ? '展开底部面板' : '折叠底部面板'" :aria-expanded="!collapsed"
            @click="toggleCollapse">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path :d="collapsed ? 'M3 10l5-5 5 5' : 'M3 6l5 5 5-5'" /></svg>
          </button>
          <button :title="maximized ? '还原面板' : '最大化面板'" @click="toggleMax">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path :d="maximized ? 'M5 1v4H1m10-4v4h4M1 11h4v4m6 0v-4h4' : 'M2 6V2h4m4 0h4v4M2 10v4h4m4 0h4v-4'" />
            </svg>
          </button>
          <button :title="current ? '关闭回测' : '关闭日志'" @click="current ? closeItem(current.id) : bottomLogs?.close()">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" /></svg>
          </button>
        </div>
        <div v-show="!collapsed" id="study-body">
          <div v-if="bottomLogs && !editorExpanded" v-show="showLogs" v-outlet="'logs'" class="log-slot" />
          <Teleport v-for="item in items" :key="item.id" to="#report-main" :disabled="!inMain(item)">
            <StudyPanel v-show="current === item || mainReport === item"
              :active="(review === item.id || (!review && (mainReport ?? current) === item)) && sourceKey(item.source) === key"
              :source="item.source" :strategy="item.strategy" :revision="item.revision" :initial="item.inputs" :configure-only="item.configureOnly" @inputs="remember(item, $event)"
              :frozen="item.pinned || item.archived"
              @ready="item.ready = $event" @reveal-chart="reveal(item)" />
          </Teleport>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.chart-stage, .main-surface:not([hidden]) { display: flex; flex-direction: column; min-height: 0; flex: 1; outline: none }
.log-slot { height: 100%; overflow: hidden }
.editor-slot { flex: 1; min-height: 0; overflow: hidden }
.file-path { margin-right: auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px }
.main-tools { display: flex; align-items: center; color: var(--text-muted); justify-content: flex-end; padding: 3px 8px; background: var(--bg-panel) }
.main-surface :deep(.study) { flex: 1; min-height: 0 }
.center-content, .bottom { display: flex; flex-direction: column; min-height: 0 }
.center-content { position: relative; flex: 1; overflow: hidden }
.document { display: flex; flex-direction: column; flex: 1; min-height: 0; isolation: isolate }
/* Let the fixed reader span adjacent panes without changing the split layout. */
.document:has(.learning.focused) { isolation: auto }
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

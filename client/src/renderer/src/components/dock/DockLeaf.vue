<script setup lang="ts">
import ProblemsPane from '../ProblemsPane.vue'
import { problems } from '../../stores/problems'
import { modified, previewTabs } from '../../stores/editorDocuments'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Splitpanes, Pane } from 'splitpanes'
import type { MdViewMode } from '../CodeEditor.vue'
import MoveMenu from './MoveMenu.vue'
import { changingLayout, editorExpanded, editors, previews, transfer, endTransfer, startTransfer, vOutlet } from './placement'
import { moveOut } from './idePlacement'
import EditorExpandButton from '../EditorExpandButton.vue'
import WorkspaceTree from '../WorkspaceTree.vue'
import WindowControls from '../WindowControls.vue'
import PanelToggle from '../PanelToggle.vue'
import {
  DOCK_ADDABLE,
  dockTabLabel,
  ideDockStore,
  type DockLeaf,
  type DockTab,
  type DropPosition
} from '../../stores/ideDock'
import {
  clearDockDropHighlight,
  dockDropHighlight,
  ensureDockDragCleanup,
  setDockDropHighlight
} from './dockDrag'
import { workspaceStore } from '../../stores/workspace'
import { layoutStore } from '../../stores/layout'
import { useWindowChrome } from '../../composables/useWindowChrome'
import { history, picker } from '../../stores/editorNavigation'
import { formatShortcut } from '../../stores/shortcuts'
import {
  paneSizesFromSplitpanesEvent,
  type SplitpanesResizePayload
} from '../../utils/splitpanesEvent'

const props = withDefaults(
  defineProps<{
    /** Accept store snapshots (possibly readonly arrays). */
    leaf: DockLeaf | (Omit<DockLeaf, 'tabs'> & { tabs: readonly DockTab[] })
    /** Host right-column window chrome in this leaf's tab row (flush to window top). */
    chromeHost?: boolean
  }>(),
  { chromeHost: false }
)

const { chrome } = useWindowChrome()
const showWindowControls = computed(() => props.chromeHost && !chrome.usesNativeControls)

const plusOpen = ref(false)
const plusRoot = ref<HTMLElement | null>(null)
const codeEditorRef = computed(() => editors.get(props.leaf.activeTabId ?? ''))
const mdViewMode = computed<MdViewMode>(() =>
  isMarkdownActive.value && (previews.get(props.leaf.activeTabId ?? '') ?? true) ? 'preview' : 'source'
)
const bodyRef = ref<HTMLElement | null>(null)
const dropPos = computed((): DropPosition | null => {
  const h = dockDropHighlight.value
  return h?.leafId === props.leaf.id ? h.position : null
})

const DRAG_MIME = 'application/x-hivelogic-dock-tab'

const activeTab = computed(() => props.leaf.tabs.find((t) => t.id === props.leaf.activeTabId) ?? null)
const isEditorActive = computed(() => activeTab.value?.kind === 'editor')
const activeEditorPath = computed(() =>
  activeTab.value?.kind === 'editor' ? activeTab.value.path : null
)
const isMarkdownActive = computed(
  () => !!activeEditorPath.value && /\.md$/i.test(activeEditorPath.value)
)
const breadcrumbParts = computed(() => {
  const path = activeEditorPath.value
  if (!path) return [] as string[]
  const root = workspaceStore.state.current?.path
  const norm = (p: string) => p.replace(/\\/g, '/')
  const full = norm(path)
  let rel = full
  if (root) {
    const r = norm(root).replace(/\/$/, '')
    if (full.toLowerCase().startsWith(r.toLowerCase() + '/')) rel = full.slice(r.length + 1)
  }
  return rel.split('/').filter(Boolean)
})
const editorPaneSize = computed(() =>
  props.leaf.fileTreeOpen ? Math.max(40, 100 - props.leaf.fileTreeSize) : 100
)
const fileTreeSize = computed(() => props.leaf.fileTreeSize)

const addableItems = computed(() => {
  const openIds = new Set(ideDockStore.collectLeaves().flatMap((l) => l.tabs.map((t) => t.id)))
  return DOCK_ADDABLE.filter(item => item.id !== (editorExpanded.value ? 'editor' : 'files')).map((item) => ({
    ...item,
    // editor always addable (opens tree); builtins disabled if already open elsewhere optional — allow re-focus
    alreadyOpen: item.id !== 'editor' && openIds.has(item.id)
  }))
})

const tabStrip = ref<HTMLElement>()
function showActiveTab() {
  tabStrip.value?.querySelector<HTMLElement>('.tab.active')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
}
watch(() => props.leaf.activeTabId, showActiveTab, { flush: 'post' })
function scrollTabs(event: WheelEvent) {
  const strip = tabStrip.value
  if (strip && strip.scrollWidth > strip.clientWidth && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    event.preventDefault()
    strip.scrollLeft += event.deltaY
  }
}

watch(activeEditorPath, (path) => {
  if (path && !changingLayout.value) workspaceStore.syncActiveEditor(path)
}, { immediate: true })

function selectTab(tab: DockTab): void {
  ideDockStore.activateTab(props.leaf.id, tab.id)
  if (tab.kind === 'editor' && tab.path) workspaceStore.syncActiveEditor(tab.path)
}

function closeTab(tab: DockTab, ev?: Event): void {
  ev?.stopPropagation()
  if (editors.get(tab.id)?.canClose() === false) return
  const tree = ideDockStore.closeTab(props.leaf.id, tab.id)
  if (tab.kind === 'editor') workspaceStore.forgetEditorTab(tab.path)
  if (!tree) layoutStore.closeRightToEmpty()
}

function togglePlus(): void {
  plusOpen.value = !plusOpen.value
}

function closePlus(): void {
  plusOpen.value = false
}

function onPlusPick(id: (typeof DOCK_ADDABLE)[number]['id']): void {
  closePlus()
  if (id === 'editor') {
    const path =
      workspaceStore.state.activeEditorPath ||
      workspaceStore.state.activeIndicatorPath ||
      workspaceStore.state.indicators[0]?.path ||
      null
    ideDockStore.openFileView(props.leaf.id, { fileTree: true, path })
    if (path && !changingLayout.value) workspaceStore.syncActiveEditor(path)
    layoutStore.ensureRightOpen()
    void workspaceStore.refreshWorkspaceLists()
    return
  }
  ideDockStore.addBuiltinToLeaf(props.leaf.id, id)
  layoutStore.ensureRightOpen()
}

function setMdViewMode(mode: MdViewMode): void {
  if (activeTab.value) previews.set(activeTab.value.id, mode === 'preview')
  if (mode === 'source') void nextTick(() => codeEditorRef.value?.focus())
}

function onToggleFileTree(): void {
  const wasOpen = props.leaf.fileTreeOpen
  ideDockStore.toggleLeafFileTree(props.leaf.id)
  if (!wasOpen) void workspaceStore.refreshWorkspaceLists()
}

async function onSearchClick(): Promise<void> {
  if (isMarkdownActive.value && mdViewMode.value === 'preview') {
    setMdViewMode('source')
    await nextTick()
  }
  codeEditorRef.value?.triggerFind()
}

function onTreeOpenFile(path: string): void {
  workspaceStore.navigate({ path, group: props.leaf.id, main: false })
}

function onFileTreeSplit(payload: SplitpanesResizePayload): void {
  if (!props.leaf.fileTreeOpen) return
  const sizes = paneSizesFromSplitpanesEvent(payload)
  if (sizes.length < 2 || sizes[1] == null) return
  ideDockStore.setLeafFileTree(props.leaf.id, true, sizes[1])
}

// Use pointer capture for editor tabs on Windows. Native OLE drops can be
// swallowed when crossing Electron's draggable title bar and chart layers.
const pointerTabs = /Win/.test(navigator.platform)
let cancelDrag: (() => void) | undefined
function beginPointerDrag(start: PointerEvent, tab: DockTab) {
  if (!pointerTabs || tab.kind !== 'editor' || start.button !== 0 ||
      (start.target as Element).closest('.tab-close')) return
  const path = tab.path
  const button = start.currentTarget as HTMLElement
  const origin = {leafId: props.leaf.id, tabId: tab.id}
  let dragging = false
  function target(e: PointerEvent) {
    const el = document.elementFromPoint(e.clientX, e.clientY)
    const leaf = el?.closest<HTMLElement>('[data-editor-leaf]')
    const body = el?.closest<HTMLElement>('.leaf-body')
    return {
      main: !editorExpanded.value && !!path && !!el?.closest('.center-col'),
      id: leaf?.dataset.editorLeaf,
      pos: body ? hitPosition(e, body) : 'center' as const,
      before: el?.closest<HTMLElement>('[data-editor-tab]')?.dataset.editorTab
    }
  }
  function move(e: PointerEvent) {
    if (e.pointerId !== start.pointerId) return
    if (!dragging) {
      if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < 5) return
      dragging = true
      previewTabs.delete(tab.id)
      if (!editorExpanded.value && path) transfer.value = {to: 'main', move: () => moveOut(tab)}
    }
    const dest = target(e)
    if (dest.id) setDockDropHighlight(dest.id, dest.pos)
    else clearDockDropHighlight()
  }
  function finish(e: PointerEvent) {
    if (e.pointerId !== start.pointerId) return
    const dest = target(e)
    cleanup()
    if (!dragging) return
    if (dest.main) moveOut(tab)
    else if (dest.id && dest.before !== tab.id) ideDockStore.dropTab(origin, dest.id, dest.pos, dest.before ?? null)
  }
  function escape(e: KeyboardEvent) { if (e.key === 'Escape') cleanup() }
  function cleanup() {
    cancelDrag = undefined
    button.removeEventListener('pointermove', move)
    button.removeEventListener('pointerup', finish)
    button.removeEventListener('lostpointercapture', cleanup)
    window.removeEventListener('keydown', escape, true)
    window.removeEventListener('blur', cleanup)
    if (button.hasPointerCapture(start.pointerId)) button.releasePointerCapture(start.pointerId)
    if (dragging) { clearDockDropHighlight(); endTransfer() }
  }
  cancelDrag?.()
  cancelDrag = cleanup
  button.setPointerCapture(start.pointerId)
  button.addEventListener('pointermove', move)
  button.addEventListener('pointerup', finish)
  button.addEventListener('lostpointercapture', cleanup)
  window.addEventListener('keydown', escape, true)
  window.addEventListener('blur', cleanup)
}

function onTabDragStart(ev: DragEvent, tab: DockTab): void {
  if (!ev.dataTransfer) return
  previewTabs.delete(tab.id)
  showActiveTab()
  ensureDockDragCleanup()
  if (!editorExpanded.value && (tab.kind === 'logs' || (tab.kind === 'editor' && tab.path))) {
    startTransfer(ev, tab.kind === 'logs' ? 'bottom' : 'main', () => moveOut(tab))
  }
  clearDockDropHighlight()
  const payload = JSON.stringify({ leafId: props.leaf.id, tabId: tab.id })
  ev.dataTransfer.setData(DRAG_MIME, payload)
  ev.dataTransfer.effectAllowed = 'move'
}

function onTabDragEnd(): void {
  clearDockDropHighlight()
}

function parseDrag(ev: DragEvent): { leafId: string; tabId: string } | null {
  const raw = ev.dataTransfer?.getData(DRAG_MIME)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { leafId: string; tabId: string }
    if (parsed?.leafId && parsed?.tabId) return parsed
    return null
  } catch {
    return null
  }
}

function hitPosition(ev: MouseEvent, el = bodyRef.value): DropPosition {
  if (!el) return 'center'
  const rect = el.getBoundingClientRect()
  const x = (ev.clientX - rect.left) / rect.width
  const y = (ev.clientY - rect.top) / rect.height
  const edge = 0.22
  if (y < edge) return 'top'
  if (y > 1 - edge) return 'bottom'
  if (x < edge) return 'left'
  if (x > 1 - edge) return 'right'
  return 'center'
}

function isDockDrag(ev: DragEvent): boolean {
  const types = [...((ev.dataTransfer?.types as string[]) || [])]
  return types.includes(DRAG_MIME)
}

function onBodyDragOver(ev: DragEvent): void {
  if (!isDockDrag(ev)) return
  ev.preventDefault()
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move'
  setDockDropHighlight(props.leaf.id, hitPosition(ev))
}

function onBodyDragLeave(ev: DragEvent): void {
  const el = bodyRef.value
  const related = ev.relatedTarget as Node | null
  // Ignore leave events that stay inside the leaf body (child nodes / overlay).
  if (el && related && el.contains(related)) return
  if (dockDropHighlight.value?.leafId === props.leaf.id) {
    clearDockDropHighlight()
  }
}

function onBodyDrop(ev: DragEvent): void {
  ev.preventDefault()
  const payload = parseDrag(ev)
  const pos = dropPos.value ?? hitPosition(ev)
  clearDockDropHighlight()
  if (!payload) return
  ideDockStore.dropTab(payload, props.leaf.id, pos)
  if (ideDockStore.isEmpty()) layoutStore.closeRightToEmpty()
}

function onTabBarDragOver(ev: DragEvent): void {
  if (!isDockDrag(ev)) return
  ev.preventDefault()
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move'
  setDockDropHighlight(props.leaf.id, 'center')
}

function onTabBarDrop(ev: DragEvent, beforeTabId?: string): void {
  ev.preventDefault()
  ev.stopPropagation()
  const payload = parseDrag(ev)
  clearDockDropHighlight()
  if (!payload) return
  ideDockStore.dropTab(payload, props.leaf.id, 'center', beforeTabId ?? null)
}

function onDocClick(event: MouseEvent): void {
  if (!plusOpen.value || !plusRoot.value) return
  if (!plusRoot.value.contains(event.target as Node)) closePlus()
}

onMounted(() => {
  showActiveTab()
  ensureDockDragCleanup()
  document.addEventListener('mousedown', onDocClick)
})
onBeforeUnmount(() => {
  cancelDrag?.()
  if (dockDropHighlight.value?.leafId === props.leaf.id) clearDockDropHighlight()
  document.removeEventListener('mousedown', onDocClick)
})
</script>

<template>
  <div class="dock-leaf" :data-editor-leaf="leaf.id">
    <div
      class="leaf-tabs"
      :class="{ 'chrome-host': chromeHost }"
      :style="
        chromeHost
          ? {
              paddingRight: showWindowControls ? '0' : `${chrome.rightInset}px`
            }
          : undefined
      "
      @dragover="onTabBarDragOver"
      @drop="onTabBarDrop($event)"
    >
      <div v-if="chromeHost" class="tabs-drag-fill" aria-hidden="true" />
      <div ref="tabStrip" class="tab-strip" @wheel="scrollTabs">
        <button
          v-for="tab in leaf.tabs"
          :key="tab.id"
          type="button"
          class="tab"
          :class="{ active: tab.id === leaf.activeTabId, temporary: previewTabs.has(tab.id) }"
          @dblclick="previewTabs.delete(tab.id)"
          :draggable="!pointerTabs || tab.kind !== 'editor'"
          :data-editor-tab="tab.id"
          @pointerdown="beginPointerDrag($event, tab)"
          :title="tab.kind === 'editor' ? tab.path : dockTabLabel(tab)"
          @click="selectTab(tab)"
          @mousedown.middle.prevent
          @auxclick.middle.prevent.stop="closeTab(tab, $event)"
          @dragstart="onTabDragStart($event, tab)"
          @dragend="onTabDragEnd"
          @dragover="onTabBarDragOver"
          @drop="onTabBarDrop($event, tab.id)"
        >
          <span class="tab-label">{{ dockTabLabel(tab) }}<template v-if="tab.kind === 'problems'"> {{ problems.length }}</template></span>
          <MoveMenu v-if="!editorExpanded && tab.kind === 'logs'" to="bottom" @move="moveOut(tab)" />
          <span class="tab-close" :class="{ dirty: tab.kind === 'editor' && modified(tab.path) }" title="关闭" @click="closeTab(tab, $event)">×</span>
        </button>
      </div>

      <div ref="plusRoot" class="plus-wrap">
        <button type="button" class="plus-btn" title="添加面板" @click="togglePlus">+</button>
        <div v-if="plusOpen" class="plus-menu" role="menu">
          <button
            v-for="item in addableItems"
            :key="item.id"
            type="button"
            role="menuitem"
            :disabled="item.disabled"
            @click="onPlusPick(item.id)"
          >
            {{ item.label }}{{ item.alreadyOpen ? '（已打开）' : '' }}
          </button>
        </div>
      </div>

      <div class="tabs-spacer" :class="{ drag: chromeHost }" />

      <template v-if="chromeHost">
        <EditorExpandButton />
        <PanelToggle side="right" :open="true" @click="layoutStore.toggleRight()" />
        <WindowControls v-if="showWindowControls" />
      </template>
    </div>

    <!-- File tools belong with the editor surface, not the window chrome row. -->
    <div v-if="isEditorActive" class="editor-titlebar">
      <button class="tool-btn" :title="`后退 (${formatShortcut('navBack')})`" :disabled="!history.back.value.length" @click="workspaceStore.go('back')">←</button>
      <button class="tool-btn" :title="`前进 (${formatShortcut('navForward')})`" :disabled="!history.forward.value.length" @click="workspaceStore.go('forward')">→</button>
      <button v-if="breadcrumbParts.length" class="crumbs" title="快速打开 (⌘/Ctrl+P)" @click="picker = 'files'">
        <template v-for="(part, i) in breadcrumbParts" :key="`${i}-${part}`">
          <span v-if="i > 0" class="crumb-sep">›</span>
          <span class="crumb" :class="{ current: i === breadcrumbParts.length - 1 }">{{
            part
          }}</span>
        </template>
      </button>
      <div v-else class="titlebar-spacer" />
      <div class="editor-tools">
        <div v-if="isMarkdownActive" class="md-mode">
          <button
            type="button"
            class="md-mode-btn"
            :class="{ active: mdViewMode === 'preview' }"
            @click="setMdViewMode('preview')"
          >
            Preview
          </button>
          <button
            type="button"
            class="md-mode-btn"
            :class="{ active: mdViewMode === 'source' }"
            @click="setMdViewMode('source')"
          >
            Source
          </button>
        </div>
        <button type="button" class="tool-btn" title="在文件中查找" @click="onSearchClick">
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
            <circle cx="7" cy="7" r="4.25" fill="none" stroke="currentColor" stroke-width="1.25" />
            <path
              d="M10.2 10.2L13.5 13.5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.25"
              stroke-linecap="round"
            />
          </svg>
        </button>
        <button
          type="button"
          class="tool-btn"
          v-if="!editorExpanded"
          :class="{ active: leaf.fileTreeOpen }"
          :title="leaf.fileTreeOpen ? '收起文件树' : '展开文件树'"
          @click="onToggleFileTree"
        >
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
            <rect
              x="1.5"
              y="2.5"
              width="13"
              height="11"
              rx="1.5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.25"
            />
            <path d="M10.75 2.5v11" fill="none" stroke="currentColor" stroke-width="1.25" />
            <path
              d="M7.6 8H4.4M6 6.4L4.4 8L6 9.6"
              fill="none"
              stroke="currentColor"
              stroke-width="1.15"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </div>
    </div>

    <div
      ref="bodyRef"
      class="leaf-body"
      :class="{ 'drop-active': !!dropPos }"
      @dragover="onBodyDragOver"
      @dragleave="onBodyDragLeave"
      @drop="onBodyDrop"
    >
      <div v-if="dropPos" class="drop-overlay" :class="`pos-${dropPos}`" />

      <template v-if="activeTab?.kind === 'agent'">
        <div v-outlet="'agent'" class="logs-host" />
      </template>
      <template v-else-if="activeTab?.kind === 'files'">
        <WorkspaceTree :nodes="workspaceStore.state.workspaceTree" :active-path="workspaceStore.state.activeEditorPath"
          @open-file="workspaceStore.navigate({ path: $event, main: false })" />
      </template>
      <ProblemsPane v-else-if="activeTab?.kind === 'problems'" />
      <template v-else-if="activeTab?.kind === 'logs'">
        <div v-outlet="'logs'" class="logs-host" />
      </template>
      <template v-else-if="activeTab?.kind === 'editor'">
        <Splitpanes class="editor-split" @resized="onFileTreeSplit">
          <Pane :size="editorPaneSize" :min-size="35">
            <div v-if="activeEditorPath" :key="activeTab.id" v-outlet="activeTab.id" class="logs-host" />
            <div v-else class="empty muted">从文件树打开文件</div>
          </Pane>
          <Pane v-if="leaf.fileTreeOpen" :size="fileTreeSize" :min-size="16">
            <div class="file-tree-pane">
              <div v-if="!workspaceStore.state.current" class="muted empty">未打开工作区</div>
              <WorkspaceTree
                v-else
                :nodes="workspaceStore.state.workspaceTree"
                :active-path="activeEditorPath"
                @open-file="onTreeOpenFile"
              />
            </div>
          </Pane>
        </Splitpanes>
      </template>
      <div v-else class="empty muted">添加面板</div>
    </div>
  </div>
</template>

<style scoped>
.tab.temporary .tab-label { font-style: italic }
.dock-leaf {
  height: 100%;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-panel);
}

.leaf-tabs {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
  height: 32px;
  padding: 0 4px 0 6px;
  flex-shrink: 0;
  border-bottom: 1px solid var(--border-soft);
  user-select: none;
}

.leaf-tabs.chrome-host {
  height: var(--topbar-h);
  min-height: var(--topbar-h);
  gap: 0;
}

.leaf-tabs.chrome-host :deep(.window-controls) {
  margin-left: 2px;
}

.tabs-drag-fill {
  position: absolute;
  inset: 0;
  z-index: 0;
  -webkit-app-region: drag;
}

.leaf-tabs.chrome-host > :not(.tabs-drag-fill) {
  position: relative;
  z-index: 1;
}

.leaf-tabs.chrome-host > :not(.tabs-drag-fill):not(.tabs-spacer) {
  -webkit-app-region: no-drag;
}

.tab-strip {
  display: flex;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
  gap: 2px;
}

.tab {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  margin-top: 4px;
  padding: 0 8px;
  border: none;
  border-radius: 6px 6px 0 0;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  flex-shrink: 0;
  max-width: 140px;
}

.leaf-tabs.chrome-host .tab {
  margin-top: 0;
  height: 28px;
  border-radius: 6px;
}

.tab-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tab-close {
  flex-shrink: 0;
  display: inline-flex;
  width: 14px;
  height: 14px;
  align-items: center;
  justify-content: center;
  border-radius: 3px;
  opacity: 0.5;
  font-size: 13px;
  line-height: 1;
}

.tab-close.dirty:not(:hover) {
  font-size: 0;
  opacity: 1;
}
.tab-close.dirty:not(:hover)::before {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
}

.tab-close:hover {
  opacity: 1;
  background: var(--bg-active);
}

.tab:hover {
  color: var(--text);
  background: var(--bg-hover);
}

.tab.active {
  color: var(--text-strong);
  background: var(--bg-elevated);
}

.plus-wrap {
  position: relative;
  flex-shrink: 0;
}

.plus-btn {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font-size: 16px;
  line-height: 1;
}

.plus-btn:hover {
  color: var(--text-strong);
  background: var(--bg-hover);
}

.plus-menu {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 40;
  min-width: 140px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-elevated);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.4);
}

.plus-menu button {
  display: block;
  width: 100%;
  text-align: left;
  padding: 7px 10px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text);
  font-size: 12px;
}

.plus-menu button:hover:not(:disabled) {
  background: var(--bg-hover);
}

.plus-menu button:disabled {
  opacity: 0.4;
}

.tabs-spacer {
  flex: 1;
  min-width: 8px;
}

.tabs-spacer.drag {
  -webkit-app-region: drag;
  align-self: stretch;
}

.editor-tools {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.md-mode {
  display: inline-flex;
  align-items: center;
  margin-right: 4px;
  padding: 2px;
  border-radius: 6px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-soft);
}

.md-mode-btn {
  height: 22px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-size: 11px;
}

.md-mode-btn:hover {
  color: var(--text);
  background: var(--bg-hover);
}

.md-mode-btn.active {
  color: var(--text-strong);
  background: var(--bg-active);
}

.tool-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  color: var(--text-muted);
  background: transparent;
}

.tool-btn:disabled { opacity: .35 }
.tool-btn:hover {
  color: var(--text-strong);
  background: var(--bg-hover);
}

.tool-btn.active {
  color: var(--text);
  background: var(--bg-active);
}

.editor-titlebar {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 26px;
  padding: 0 6px 0 10px;
  flex-shrink: 0;
  border-bottom: 1px solid var(--border-soft);
}

.titlebar-spacer {
  flex: 1;
  min-width: 0;
}

.editor-titlebar .crumbs {
  background: transparent;
  border: none;
  color: inherit;
  cursor: pointer;
  flex: 1;
  min-width: 0;
}

.editor-titlebar .editor-tools {
  flex-shrink: 0;
  margin-left: auto;
}

.crumbs {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  color: var(--text-muted);
}

.crumb {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 140px;
}

.crumb.current {
  color: var(--text);
  max-width: 220px;
}

.crumb-sep {
  opacity: 0.55;
  font-size: 11px;
}

.leaf-body {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.leaf-body.drop-active {
  outline: 1px dashed transparent;
}

.drop-overlay {
  position: absolute;
  inset: 0;
  z-index: 20;
  pointer-events: none;
  background: rgba(55, 148, 255, 0.12);
  border: 1px solid var(--accent);
}

.drop-overlay.pos-left {
  right: 50%;
}

.drop-overlay.pos-right {
  left: 50%;
}

.drop-overlay.pos-top {
  bottom: 50%;
}

.drop-overlay.pos-bottom {
  top: 50%;
}

.drop-overlay.pos-center {
  inset: 8%;
  border-radius: 6px;
}

.logs-host,
.editor-split {
  height: 100%;
}

.file-tree-pane {
  height: 100%;
  min-width: 0;
  border-left: 1px solid var(--border-soft);
  background: var(--bg-panel);
  overflow: hidden;
}

.empty {
  padding: 16px 12px;
  font-size: 12px;
}
</style>

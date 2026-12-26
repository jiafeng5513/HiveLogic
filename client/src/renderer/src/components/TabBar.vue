<script setup lang="ts">
import { modified, previewTabs } from '../stores/editorDocuments'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import MoveMenu from './dock/MoveMenu.vue'
import { activeDocument, activateDocument, documents, startTransfer } from './dock/placement'
import { tabsStore } from '../stores/tabs'

const scrollEl = ref<HTMLElement | null>(null)
const canScrollLeft = ref(false)
const canScrollRight = ref(false)
/** Visual-only thumb: left% / width% of the indicator track. */
const thumbLeft = ref(0)
const thumbWidth = ref(100)
const overflow = computed(() => canScrollLeft.value || canScrollRight.value)

const SCROLL_STEP = 180

function updateScrollState(): void {
  const el = scrollEl.value
  if (!el) {
    canScrollLeft.value = false
    canScrollRight.value = false
    thumbLeft.value = 0
    thumbWidth.value = 100
    return
  }
  const { scrollLeft, scrollWidth, clientWidth } = el
  const max = scrollWidth - clientWidth
  canScrollLeft.value = scrollLeft > 1
  canScrollRight.value = max > 1 && scrollLeft < max - 1

  if (max <= 0 || scrollWidth <= 0) {
    thumbLeft.value = 0
    thumbWidth.value = 100
    return
  }
  const ratio = clientWidth / scrollWidth
  const widthPct = Math.max(8, ratio * 100)
  const travel = 100 - widthPct
  thumbWidth.value = widthPct
  thumbLeft.value = travel * (scrollLeft / max)
}

function scrollByDir(dir: -1 | 1): void {
  const el = scrollEl.value
  if (!el) return
  el.scrollBy({ left: dir * SCROLL_STEP, behavior: 'smooth' })
}

function onWheel(event: WheelEvent): void {
  const el = scrollEl.value
  if (!el) return
  const max = el.scrollWidth - el.clientWidth
  if (max <= 0) return
  const delta =
    Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
  if (!delta) return
  event.preventDefault()
  el.scrollLeft += delta
  updateScrollState()
}

function onMiddleClick(event: MouseEvent, tabId: string): void {
  if (event.button === 1) {
    event.preventDefault()
    tabsStore.closeTab(tabId)
  }
}

function scrollActiveIntoView(): void {
  const el = scrollEl.value
  if (!el) return
  const active = el.querySelector<HTMLElement>('.tab.active')
  active?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' })
  requestAnimationFrame(updateScrollState)
}

type TabDrag = {
  id: string
  pointerId: number
  startX: number
  startScroll: number
  from: number
  to: number
  active: boolean
  button: HTMLElement
}

let drag: TabDrag | null = null
let suppressClick = false
let scrollRaf = 0

function appTabButtons(): HTMLElement[] {
  const row = scrollEl.value?.querySelector('.tabs-row')
  return row ? [...row.querySelectorAll<HTMLElement>(':scope > .tab:not(.extra)')] : []
}

function clearTabTransforms(): void {
  for (const el of appTabButtons()) {
    el.style.transform = ''
    el.classList.remove('dragging')
  }
  scrollEl.value?.querySelector('.tabs-row')?.classList.remove('reordering')
}

function stopTabDragListeners(): void {
  window.removeEventListener('pointermove', onTabPointerMove)
  window.removeEventListener('pointerup', onTabPointerUp)
  window.removeEventListener('pointercancel', onTabPointerUp)
  if (scrollRaf) {
    cancelAnimationFrame(scrollRaf)
    scrollRaf = 0
  }
}

function edgeScroll(clientX: number): void {
  const scroller = scrollEl.value
  if (!scroller) return
  const rect = scroller.getBoundingClientRect()
  const edge = 28
  if (clientX < rect.left + edge) scroller.scrollLeft -= 14
  else if (clientX > rect.right - edge) scroller.scrollLeft += 14
}

function paintTabDrag(clientX: number): void {
  const session = drag
  const scroller = scrollEl.value
  const row = scroller?.querySelector('.tabs-row')
  if (!session?.active || !scroller || !row) return
  const buttons = appTabButtons()
  const dragged = buttons[session.from]
  if (!dragged || buttons.length !== tabsStore.state.tabs.length) return
  const rowLeft = row.getBoundingClientRect().left
  const scrollDx = scroller.scrollLeft - session.startScroll
  const translate = clientX - session.startX + scrollDx
  const width = dragged.offsetWidth
  const visualCenter = rowLeft + dragged.offsetLeft + translate + width / 2
  let to = 0
  buttons.forEach((el, index) => {
    if (index === session.from) return
    const mid = rowLeft + el.offsetLeft + el.offsetWidth / 2
    if (visualCenter > mid) to += 1
  })
  session.to = to
  buttons.forEach((el, index) => {
    if (index === session.from) {
      el.style.transform = `translateX(${translate}px)`
      el.classList.add('dragging')
      return
    }
    let shift = 0
    if (session.from < to && index > session.from && index <= to) shift = -width
    else if (to < session.from && index >= to && index < session.from) shift = width
    el.style.transform = shift ? `translateX(${shift}px)` : ''
  })
}

let lastPointerX = 0

function onTabPointerMove(event: PointerEvent): void {
  const session = drag
  if (!session || event.pointerId !== session.pointerId) return
  lastPointerX = event.clientX
  const dx = event.clientX - session.startX
  if (!session.active) {
    if (Math.abs(dx) < 4) return
    session.active = true
    session.button.setPointerCapture(session.pointerId)
    scrollEl.value?.querySelector('.tabs-row')?.classList.add('reordering')
  }
  event.preventDefault()
  edgeScroll(event.clientX)
  paintTabDrag(event.clientX)
  if (!scrollRaf) {
    const tick = () => {
      scrollRaf = 0
      if (!drag?.active) return
      const scroller = scrollEl.value
      if (!scroller) return
      const rect = scroller.getBoundingClientRect()
      if (lastPointerX < rect.left + 28 || lastPointerX > rect.right - 28) {
        edgeScroll(lastPointerX)
        paintTabDrag(lastPointerX)
        scrollRaf = requestAnimationFrame(tick)
      }
    }
    scrollRaf = requestAnimationFrame(tick)
  }
}

function onTabPointerUp(event: PointerEvent): void {
  const session = drag
  if (!session || event.pointerId !== session.pointerId) return
  stopTabDragListeners()
  const moved = session.active && session.to !== session.from
  clearTabTransforms()
  drag = null
  if (!session.active) return
  suppressClick = true
  window.setTimeout(() => {
    suppressClick = false
  }, 0)
  if (moved) tabsStore.moveTab(session.id, session.to)
}

function onTabPointerDown(event: PointerEvent, tabId: string): void {
  if (event.button !== 0) return
  if ((event.target as HTMLElement).closest('.close')) return
  const buttons = appTabButtons()
  const from = buttons.findIndex((el) => el.dataset.tabId === tabId)
  if (from < 0) return
  activateDocument('')
  tabsStore.setActive(tabId)
  drag = {
    id: tabId,
    pointerId: event.pointerId,
    startX: event.clientX,
    startScroll: scrollEl.value?.scrollLeft ?? 0,
    from,
    to: from,
    active: false,
    button: event.currentTarget as HTMLElement
  }
  lastPointerX = event.clientX
  window.addEventListener('pointermove', onTabPointerMove)
  window.addEventListener('pointerup', onTabPointerUp)
  window.addEventListener('pointercancel', onTabPointerUp)
}

function onTabClick(event: MouseEvent, tabId: string): void {
  if (suppressClick) {
    suppressClick = false
    event.preventDefault()
    event.stopPropagation()
    return
  }
  activateDocument('')
  tabsStore.setActive(tabId)
}

let resizeObs: ResizeObserver | null = null

onMounted(() => {
  const el = scrollEl.value
  if (!el) return
  updateScrollState()
  resizeObs = new ResizeObserver(() => updateScrollState())
  resizeObs.observe(el)
  el.addEventListener('scroll', updateScrollState, { passive: true })
  el.addEventListener('wheel', onWheel, { passive: false })
})

onBeforeUnmount(() => {
  resizeObs?.disconnect()
  resizeObs = null
  stopTabDragListeners()
  drag = null
  const el = scrollEl.value
  if (!el) return
  el.removeEventListener('scroll', updateScrollState)
  el.removeEventListener('wheel', onWheel)
})

watch(
  () => [tabsStore.state.tabs.length, tabsStore.state.activeTabId, documents.size, activeDocument.value] as const,
  async () => {
    await nextTick()
    updateScrollState()
    scrollActiveIntoView()
  }
)
</script>

<template>
  <div class="tabbar" role="tablist">
    <button
      v-show="canScrollLeft"
      class="scroll-btn"
      type="button"
      title="向左滚动"
      aria-label="向左滚动标签"
      @click="scrollByDir(-1)"
    >
      ‹
    </button>

    <div class="tabs-pane">
      <div ref="scrollEl" class="tabs-scroll">
        <div class="tabs-row">
          <button
            v-for="tab in tabsStore.state.tabs"
            :key="tab.id"
            class="tab"
            :class="{
              active: !activeDocument && tab.id === tabsStore.state.activeTabId,
              settings: tab.kind === 'settings',
              newtab: tab.kind === 'newtab',
              screener: tab.kind === 'screener'
            }"
            type="button"
            role="tab"
            :data-tab-id="tab.id"
            :aria-selected="!activeDocument && tab.id === tabsStore.state.activeTabId"
            @pointerdown="onTabPointerDown($event, tab.id)"
            @click="onTabClick($event, tab.id)"
            @mousedown="onMiddleClick($event, tab.id)"
          >
            <span class="title">{{ tab.title }}</span>
            <span class="close" title="关闭" @click.stop="tabsStore.closeTab(tab.id)">×</span>
          </button>
          <div v-for="view in documents.values()" :key="view.id" class="tab extra"
            :class="{ active: activeDocument === view.id, temporary: previewTabs.has(view.id) }"
            @dblclick="previewTabs.delete(view.id)" role="tab" tabindex="0"
            :aria-selected="activeDocument === view.id" :title="view.title" draggable="true"
            @dragstart="previewTabs.delete(view.id); startTransfer($event, view.home, view.restore)"
            @click="activateDocument(view.id)" @keydown.enter.self="activateDocument(view.id)"
            @auxclick.middle.prevent="view.close()">
            <span class="title">{{ view.title }}</span>
            <MoveMenu v-if="view.home === 'bottom'" to="bottom" @move="view.restore()" />
            <span class="close" :class="{ dirty: view.id.startsWith('file:') && modified(view.id.slice(5)) }" title="关闭" @click.stop="view.close()">×</span>
          </div>
        </div>
      </div>
      <div
        v-show="overflow"
        class="scroll-hint"
        aria-hidden="true"
      >
        <div
          class="scroll-hint-thumb"
          :style="{ left: `${thumbLeft}%`, width: `${thumbWidth}%` }"
        />
      </div>
    </div>

    <button
      v-show="canScrollRight"
      class="scroll-btn"
      type="button"
      title="向右滚动"
      aria-label="向右滚动标签"
      @click="scrollByDir(1)"
    >
      ›
    </button>

    <button class="add" type="button" title="新标签页" @click="tabsStore.openNewTab()">
      +
    </button>
    <div class="drag-rest" aria-hidden="true" />
  </div>
</template>

<style scoped>
.tabbar {
  display: flex;
  align-items: stretch;
  flex: 1;
  min-width: 0;
  height: 100%;
}

.tabs-pane {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
}

.tabs-scroll {
  display: flex;
  align-items: stretch;
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  -ms-overflow-style: none;
  -webkit-app-region: no-drag;
}

.tabs-scroll::-webkit-scrollbar {
  width: 0;
  height: 0;
  display: none;
}

.tabs-row {
  display: flex;
  align-items: stretch;
  gap: 0;
  width: max-content;
  min-width: 100%;
  padding: 0 2px;
}

/* Visual-only position hint — not interactive / not draggable. */
.scroll-hint {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 1px;
  pointer-events: none;
  background: rgba(255, 255, 255, 0.06);
}

.scroll-hint-thumb {
  position: absolute;
  top: 0;
  height: 100%;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.35);
  pointer-events: none;
}

.scroll-btn {
  flex: 0 0 22px;
  width: 22px;
  border: none;
  border-radius: 4px;
  margin: 4px 0 0;
  background: transparent;
  color: var(--text-muted);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  -webkit-app-region: no-drag;
}

.scroll-btn:hover {
  background: var(--bg-hover);
  color: var(--text-strong);
}

.drag-rest {
  flex: 1 1 auto;
  min-width: 24px;
  height: 100%;
  -webkit-app-region: drag;
}

.tab.temporary .title { font-style: italic }
.tab.extra { max-width: 300px; cursor: pointer; box-sizing: border-box; font-size: 13px }
.tabs-row.reordering .tab:not(.dragging):not(.extra) {
  transition: transform 80ms ease;
}

.tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 160px;
  height: calc(100% - 5px);
  margin-top: 5px;
  margin-right: 1px;
  padding: 0 8px 0 12px;
  border: 1px solid transparent;
  border-bottom: none;
  border-radius: 7px 7px 0 0;
  background: transparent;
  color: var(--text-muted);
  flex-shrink: 0;
  cursor: grab;
  user-select: none;
  touch-action: none;
  -webkit-app-region: no-drag;
}

.tab.dragging {
  z-index: 5;
  cursor: grabbing;
  background: #3f3f46;
  color: var(--text-strong);
}

/* Chrome-style hairline between idle tabs */
.tab:not(.active):not(:hover) + .tab:not(.active):not(:hover)::before {
  content: '';
  position: absolute;
  left: 0;
  top: 28%;
  bottom: 28%;
  width: 1px;
  background: rgba(255, 255, 255, 0.22);
  pointer-events: none;
}

.tab:hover {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text);
  z-index: 1;
}

.tab.active {
  z-index: 2;
  background: #3f3f46;
  border-color: rgba(255, 255, 255, 0.14);
  color: var(--text-strong);
  font-weight: 600;
  box-shadow: inset 0 -2px 0 var(--accent);
}

.tab.active .close {
  opacity: 0.75;
}

.tab.settings .title,
.tab.newtab .title,
.tab.screener .title {
  font-style: italic;
}

.title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 4px;
  font-size: 14px;
  line-height: 1;
  opacity: 0.55;
}

.close.dirty:not(:hover) {
  font-size: 0;
  opacity: 1;
}
.close.dirty:not(:hover)::before {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
}

.close:hover {
  opacity: 1;
  background: var(--bg-active);
}

.add {
  width: 28px;
  flex-shrink: 0;
  border: none;
  border-radius: 6px;
  color: var(--text-muted);
  font-size: 16px;
  -webkit-app-region: no-drag;
}

.add:hover {
  background: var(--bg-hover);
  color: var(--text-strong);
}
</style>

<script setup lang="ts">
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
            :aria-selected="!activeDocument && tab.id === tabsStore.state.activeTabId"
            @click="activateDocument(''); tabsStore.setActive(tab.id)"
            @mousedown="onMiddleClick($event, tab.id)"
          >
            <span class="title">{{ tab.title }}</span>
            <span class="close" title="关闭" @click.stop="tabsStore.closeTab(tab.id)">×</span>
          </button>
          <div v-for="view in documents.values()" :key="view.id" class="tab extra"
            :class="{ active: activeDocument === view.id }" role="tab" tabindex="0"
            :aria-selected="activeDocument === view.id" :title="view.title" draggable="true"
            @dragstart="startTransfer($event, view.home, view.restore)"
            @click="activateDocument(view.id)" @keydown.enter.self="activateDocument(view.id)"
            @auxclick.middle.prevent="view.close()">
            <span class="title">{{ view.title }}</span>
            <MoveMenu v-if="view.home === 'bottom'" to="bottom" @move="view.restore()" />
            <span class="close" title="关闭" @click.stop="view.close()">×</span>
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

.tab.extra { max-width: 300px; cursor: pointer; box-sizing: border-box; font-size: 13px }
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
  -webkit-app-region: no-drag;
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

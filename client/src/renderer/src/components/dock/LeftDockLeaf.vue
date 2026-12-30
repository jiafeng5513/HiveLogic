<script setup lang="ts">
import { requestStudy } from '../../stores/study'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import StudyConfigDock from '../StudyConfigDock.vue'
import ScriptList from '../ScriptList.vue'
import ScriptWizard from '../ScriptWizard.vue'
import ParamsPanel from '../ParamsPanel.vue'
import {
  LEFT_DOCK_ADDABLE,
  leftDockStore,
  leftDockTabLabel,
  type LeftDockKind,
  type LeftDockLeaf,
  type LeftDockTab,
  type LeftDropPosition
} from '../../stores/leftDock'
import {
  clearLeftDockDropHighlight,
  ensureLeftDockDragCleanup,
  leftDockDropHighlight,
  setLeftDockDropHighlight
} from './leftDockDrag'
import { chartStore } from '../../stores/chart'
import { screenerStore } from '../../stores/screener'
import { workspaceStore } from '../../stores/workspace'
import { layoutStore } from '../../stores/layout'
import { tabsStore } from '../../stores/tabs'
import {
  EXCHANGE_LABEL,
  PRODUCT_LABEL,
  instrumentKey,
  type WatchlistItem
} from '../../market/types'
import { schedulePythonRecalculate, unloadPythonIndicator } from '../../python/orchestrator'

const props = defineProps<{
  leaf: LeftDockLeaf | (Omit<LeftDockLeaf, 'tabs'> & { tabs: readonly LeftDockTab[] })
}>()

const plusOpen = ref(false)
const plusRoot = ref<HTMLElement | null>(null)
const bodyRef = ref<HTMLElement | null>(null)

const DRAG_MIME = 'application/x-hivelogic-left-dock-tab'

const dropPos = computed((): LeftDropPosition | null => {
  const h = leftDockDropHighlight.value
  return h?.leafId === props.leaf.id ? h.position : null
})

const activeTab = computed(
  () => props.leaf.tabs.find((t) => t.id === props.leaf.activeTabId) ?? null
)
watch([bodyRef, () => activeTab.value?.kind, () => {
  const name = workspaceStore.state.revealIndicator
  return name && workspaceStore.state.indicators.some(file => file.name === name) ? name : null
}], ([body, kind, name]) => {
  if (kind === 'indicators' && name) {
    body?.querySelector('.indicator-row.extracted')?.scrollIntoView({ block: 'center' })
  }
}, { flush: 'post' })

const activeSymbol = computed(() => tabsStore.activeChartSymbol.value)

const addableItems = computed(() => {
  const openIds = new Set(leftDockStore.collectLeaves().flatMap((l) => l.tabs.map((t) => t.id)))
  return LEFT_DOCK_ADDABLE.map((item) => ({
    ...item,
    alreadyOpen: openIds.has(item.id)
  }))
})

watch(
  () => workspaceStore.state.current?.path,
  () => {
    void workspaceStore.refreshWorkspaceLists()
  }
)

function selectTab(tab: LeftDockTab): void {
  leftDockStore.activateTab(props.leaf.id, tab.id)
}

function closeTab(tab: LeftDockTab, ev?: Event): void {
  ev?.stopPropagation()
  const tree = leftDockStore.closeTab(props.leaf.id, tab.id)
  if (!tree) layoutStore.closeLeftToEmpty()
}

function togglePlus(): void {
  plusOpen.value = !plusOpen.value
}

function closePlus(): void {
  plusOpen.value = false
}

function onPlusPick(id: LeftDockKind): void {
  closePlus()
  leftDockStore.addBuiltinToLeaf(props.leaf.id, id)
  layoutStore.ensureLeftOpen()
  if (id === 'indicators' || id === 'strategies' || id === 'backtest') {
    void workspaceStore.refreshWorkspaceLists()
  }
}

function selectSymbol(item: WatchlistItem): void {
  chartStore.setSymbol(item.symbol, item.product, item.exchange)
  tabsStore.openChartTab(item.symbol, {
    focus: true,
    product: item.product,
    exchange: item.exchange
  })
}

function removeWatchlistItem(item: WatchlistItem, event: Event): void {
  event.stopPropagation()
  chartStore.removeFromWatchlist(item.symbol, item.product, item.exchange)
}

function resolveIsTradFi(item: WatchlistItem): boolean {
  if (item.isTradFi) return true
  const key = instrumentKey(item)
  return screenerStore.state.rows.some((r) => instrumentKey(r) === key && r.isTradFi)
}

function watchlistLabel(item: WatchlistItem): string {
  const bits = [item.symbol, EXCHANGE_LABEL[item.exchange]]
  if (item.product !== 'spot') bits.push(PRODUCT_LABEL[item.product])
  if (resolveIsTradFi(item)) bits.push('TradFi')
  return bits.join(' · ')
}

function selectIndicator(path: string): void {
  workspaceStore.setActiveIndicator(path)
  if (workspaceStore.isIndicatorEnabled(path)) {
    schedulePythonRecalculate('select-indicator', 200)
  }
}

function onToggleIndicator(path: string, ev: Event): void {
  ev.stopPropagation()
  const enabled = (ev.target as HTMLInputElement).checked
  workspaceStore.setIndicatorEnabled(path, enabled)
  if (enabled) {
    layoutStore.setMode('code')
    schedulePythonRecalculate('toggle-indicator', 120)
  } else {
    unloadPythonIndicator(path)
  }
}

const creatingScript = ref(false)
function startStudy(strategy: string) {
  requestStudy(strategy)
  leftDockStore.openBuiltin('backtest')
}

function selectStrategy(path: string): void {
  workspaceStore.openEditorFile(path)
}

function onTabDragStart(ev: DragEvent, tab: LeftDockTab): void {
  if (!ev.dataTransfer) return
  ensureLeftDockDragCleanup()
  clearLeftDockDropHighlight()
  const payload = JSON.stringify({ leafId: props.leaf.id, tabId: tab.id })
  ev.dataTransfer.setData(DRAG_MIME, payload)
  ev.dataTransfer.effectAllowed = 'move'
}

function onTabDragEnd(): void {
  clearLeftDockDropHighlight()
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

function hitPosition(ev: DragEvent): LeftDropPosition {
  const el = bodyRef.value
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

function isLeftDockDrag(ev: DragEvent): boolean {
  const types = [...((ev.dataTransfer?.types as string[]) || [])]
  return types.includes(DRAG_MIME)
}

function onBodyDragOver(ev: DragEvent): void {
  if (!isLeftDockDrag(ev)) return
  ev.preventDefault()
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move'
  setLeftDockDropHighlight(props.leaf.id, hitPosition(ev))
}

function onBodyDragLeave(ev: DragEvent): void {
  const el = bodyRef.value
  const related = ev.relatedTarget as Node | null
  if (el && related && el.contains(related)) return
  if (leftDockDropHighlight.value?.leafId === props.leaf.id) {
    clearLeftDockDropHighlight()
  }
}

function onBodyDrop(ev: DragEvent): void {
  ev.preventDefault()
  const payload = parseDrag(ev)
  const pos = dropPos.value ?? hitPosition(ev)
  clearLeftDockDropHighlight()
  if (!payload) return
  leftDockStore.dropTab(payload, props.leaf.id, pos)
  if (leftDockStore.isEmpty()) layoutStore.closeLeftToEmpty()
}

function onTabBarDragOver(ev: DragEvent): void {
  if (!isLeftDockDrag(ev)) return
  ev.preventDefault()
  if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move'
  setLeftDockDropHighlight(props.leaf.id, 'center')
}

function onTabBarDrop(ev: DragEvent, beforeTabId?: string): void {
  ev.preventDefault()
  ev.stopPropagation()
  const payload = parseDrag(ev)
  clearLeftDockDropHighlight()
  if (!payload) return
  leftDockStore.dropTab(payload, props.leaf.id, 'center', beforeTabId ?? null)
}

function onDocClick(event: MouseEvent): void {
  if (!plusOpen.value || !plusRoot.value) return
  if (!plusRoot.value.contains(event.target as Node)) closePlus()
}

onMounted(() => {
  ensureLeftDockDragCleanup()
  document.addEventListener('mousedown', onDocClick)
})
onBeforeUnmount(() => {
  if (leftDockDropHighlight.value?.leafId === props.leaf.id) clearLeftDockDropHighlight()
  document.removeEventListener('mousedown', onDocClick)
})
</script>

<template>
  <div class="dock-leaf">
    <div class="leaf-tabs" @dragover="onTabBarDragOver" @drop="onTabBarDrop($event)">
      <button
        v-for="tab in leaf.tabs"
        :key="tab.id"
        type="button"
        class="tab"
        :class="{ active: tab.id === leaf.activeTabId }"
        draggable="true"
        :title="leftDockTabLabel(tab)"
        @click="selectTab(tab)"
        @dragstart="onTabDragStart($event, tab)"
        @dragend="onTabDragEnd"
        @dragover="onTabBarDragOver"
        @drop="onTabBarDrop($event, tab.id)"
      >
        <span class="tab-label">{{ leftDockTabLabel(tab) }}</span>
        <span class="tab-close" title="关闭" @click="closeTab(tab, $event)">×</span>
      </button>

      <div ref="plusRoot" class="plus-wrap">
        <button type="button" class="plus-btn" title="添加面板" @click="togglePlus">+</button>
        <div v-if="plusOpen" class="plus-menu" role="menu">
          <button
            v-for="item in addableItems"
            :key="item.id"
            type="button"
            role="menuitem"
            @click="onPlusPick(item.id)"
          >
            {{ item.label }}{{ item.alreadyOpen ? '（已打开）' : '' }}
          </button>
        </div>
      </div>

      <div class="tabs-spacer" />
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

      <ul v-if="activeTab?.kind === 'indicators'" class="list panel-list">
        <li class="list-item">
          <button class="study-btn new-script" :disabled="!workspaceStore.state.current"
            @click="creatingScript = true">＋ 新建指标</button>
          <ScriptWizard folder="indicators" v-if="creatingScript" @close="creatingScript = false" />
        </li>
        <ScriptList :reveal="workspaceStore.state.revealIndicator" :files="workspaceStore.state.indicators" v-slot="{ file, label, indent }">
        <li :style="{ marginLeft: indent }"
          :key="file.path"
          class="list-item indicator-row"
          :class="{ active: file.path === workspaceStore.state.activeIndicatorPath,
            extracted: file.name === workspaceStore.state.revealIndicator }"
          @click="selectIndicator(file.path)"
        >
          <span class="indicator-name" :title="file.name">{{ label }}</span>
          <label
            class="capsule-switch"
            :title="workspaceStore.isIndicatorEnabled(file.path) ? '关闭指标' : '启用指标'"
            @click.stop
          >
            <input
              type="checkbox"
              role="switch"
              :checked="workspaceStore.isIndicatorEnabled(file.path)"
              :aria-label="`切换 ${file.name}`"
              @change="onToggleIndicator(file.path, $event)"
            />
            <span class="capsule-track" aria-hidden="true">
              <span class="capsule-thumb" />
            </span>
          </label>
        </li>
        </ScriptList>
      </ul>

      <ul v-else-if="activeTab?.kind === 'strategies'" class="list panel-list">
        <li class="list-item">
          <button class="study-btn new-script" :disabled="!workspaceStore.state.current"
            @click="creatingScript = true">＋ 新建策略</button>
          <ScriptWizard folder="strategies" v-if="creatingScript" @close="creatingScript = false" />
        </li>
        <ScriptList :files="workspaceStore.state.strategies" v-slot="{ file, label, indent }">
        <li :style="{ marginLeft: indent }"
          :key="file.path"
          class="list-item"
          :class="{ active: file.path === workspaceStore.state.activeEditorPath }"
          @click="selectStrategy(file.path)"
        >
          <span class="indicator-name" :title="file.name">{{ label }}</span>
          <button class="study-btn"
            title="用当前图表已收盘行情运行此策略" @click.stop="startStudy(file.name)">基础回测</button>
        </li>
        </ScriptList>
      </ul>

      <ul v-else-if="activeTab?.kind === 'watchlist'" class="list panel-list">
        <li
          v-for="item in chartStore.state.watchlist"
          :key="instrumentKey(item)"
          class="list-item watch-item"
          :class="{
            active:
              item.symbol === activeSymbol &&
              item.exchange ===
                (tabsStore.activeTab.value?.kind === 'chart'
                  ? tabsStore.activeTab.value.exchange || 'binance'
                  : 'binance') &&
              item.product ===
                (tabsStore.activeTab.value?.kind === 'chart'
                  ? tabsStore.activeTab.value.product ||
                    tabsStore.activeTab.value.market ||
                    'spot'
                  : 'spot')
          }"
          @click="selectSymbol(item)"
        >
          <span class="watch-label">{{ watchlistLabel(item) }}</span>
          <button
            type="button"
            class="watch-remove"
            title="移出自选"
            @click="removeWatchlistItem(item, $event)"
          >
            ×
          </button>
        </li>
      </ul>

      <StudyConfigDock v-else-if="activeTab?.kind === 'backtest'" />
      <div v-else-if="activeTab?.kind === 'params'" class="params-host">
        <ParamsPanel embedded />
      </div>

      <div v-else class="empty muted">添加面板</div>
    </div>
  </div>
</template>

<style scoped>
.study-btn { margin-left: auto; color: var(--accent); background: var(--bg-active); padding: 2px 5px; border-radius: 4px; cursor: pointer; border: 0; white-space: nowrap; }
.new-script { margin-left: 0; padding: 4px 8px }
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
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  min-height: 32px;
  padding: 0 4px 2px 6px;
  flex-shrink: 0;
  border-bottom: 1px solid var(--border-soft);
  user-select: none;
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
  max-width: 120px;
}

.tab-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tab-close {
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
  right: 4px;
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

.plus-menu button:hover {
  background: var(--bg-hover);
}

.tabs-spacer {
  flex: 1;
  min-width: 8px;
}

.leaf-body {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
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

.panel-list {
  flex: 1;
  height: auto;
  min-height: 0;
}

.params-host {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.indicator-row.extracted {
  box-shadow: inset 3px 0 var(--accent);
  background: var(--bg-active);
  color: var(--accent);
}

.indicator-row {
  gap: 8px;
}

.indicator-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.capsule-switch {
  --sw-w: 32px;
  --sw-h: 18px;
  --sw-pad: 2px;
  position: relative;
  flex-shrink: 0;
  display: inline-flex;
  width: var(--sw-w);
  height: var(--sw-h);
  cursor: pointer;
}

.capsule-switch input {
  position: absolute;
  inset: 0;
  z-index: 2;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: inherit;
}

.capsule-track {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  background: var(--bg-active);
  border: 1px solid var(--border-soft);
  transition: background 0.16s ease, border-color 0.16s ease;
  pointer-events: none;
}

.capsule-thumb {
  position: absolute;
  top: var(--sw-pad);
  left: var(--sw-pad);
  width: calc(var(--sw-h) - var(--sw-pad) * 2);
  height: calc(var(--sw-h) - var(--sw-pad) * 2);
  border-radius: 50%;
  background: var(--text-strong);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
  transition: transform 0.16s cubic-bezier(0.4, 0, 0.2, 1);
  pointer-events: none;
}

.capsule-switch input:checked + .capsule-track {
  background: var(--accent);
  border-color: transparent;
}

.capsule-switch input:checked + .capsule-track .capsule-thumb {
  transform: translateX(calc(var(--sw-w) - var(--sw-h)));
}

.capsule-switch input:focus-visible + .capsule-track {
  outline: 2px solid color-mix(in srgb, var(--accent) 45%, transparent);
  outline-offset: 2px;
}

.watch-item {
  justify-content: space-between;
}

.watch-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.watch-remove {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1;
  opacity: 0;
}

.watch-item:hover .watch-remove,
.watch-item.active .watch-remove {
  opacity: 0.7;
}

.watch-remove:hover {
  opacity: 1 !important;
  color: var(--text-strong);
  background: var(--bg-active);
}

.empty {
  padding: 12px 8px;
  font-size: 12px;
}
</style>

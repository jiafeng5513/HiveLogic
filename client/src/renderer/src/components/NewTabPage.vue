<script setup lang="ts">
import { computed, ref } from 'vue'
import { tabsStore } from '../stores/tabs'
import { layoutsStore, type ChartLayout } from '../stores/layouts'
import brandIcon from '../assets/brand/icon.svg'

const props = defineProps<{
  tabId: string
}>()

const renameId = ref<string | null>(null)
const renameValue = ref('')
const menuId = ref<string | null>(null)

const layouts = computed(() => layoutsStore.allLayouts.value)

function hasContent(item: ChartLayout): boolean {
  return typeof item.content === 'string' && item.content.length > 0
}

function layoutMeta(item: ChartLayout): string {
  if (item.kind === 'grid') {
    const shape = item.gridLayout || '多图'
    return `${shape} · ${item.symbol} · ${item.timeframe}`
  }
  return `${item.symbol} · ${item.timeframe}`
}

function startChart(): void {
  tabsStore.launchChartFromNewTab(
    props.tabId,
    tabsStore.DEFAULT_SYMBOL,
    tabsStore.DEFAULT_TIMEFRAME
  )
}

function startGrid(gridLayout: string): void {
  const created = tabsStore.openChartTab(tabsStore.DEFAULT_SYMBOL, {
    forceNew: true,
    replaceTabId: props.tabId,
    timeframe: tabsStore.DEFAULT_TIMEFRAME,
    paneMode: 'grid',
    gridLayout,
    focus: true
  })
  if (!created) return
}

function openSettings(): void {
  tabsStore.openSettingsTab()
}

function openScreener(): void {
  tabsStore.openScreenerTab({ replaceTabId: props.tabId })
}

function cloneLayout(layoutId: string): void {
  const created = layoutsStore.cloneLayout(layoutId)
  if (created) tabsStore.closeTab(props.tabId)
}

function openMenu(id: string, event: Event): void {
  event.stopPropagation()
  menuId.value = menuId.value === id ? null : id
}

function beginRename(item: ChartLayout, event: Event): void {
  event.stopPropagation()
  if (item.builtIn) return
  renameId.value = item.id
  renameValue.value = item.name
  menuId.value = null
}

function confirmRename(): void {
  if (!renameId.value) return
  layoutsStore.renameLayout(renameId.value, renameValue.value)
  renameId.value = null
}

function starLayout(item: ChartLayout, event: Event): void {
  event.stopPropagation()
  if (item.builtIn) return
  layoutsStore.toggleStar(item.id)
  menuId.value = null
}

function deleteLayout(item: ChartLayout, event: Event): void {
  event.stopPropagation()
  if (item.builtIn) return
  if (window.confirm(`删除布局「${item.name}」？`)) {
    layoutsStore.removeLayout(item.id)
  }
  menuId.value = null
}

const comingSoon = [
  { id: 'news', title: '新闻流', hint: '即将推出' },
  { id: 'heatmap', title: '热图', hint: '即将推出' }
]
</script>

<template>
  <section class="newtab" @click="menuId = null">
    <header class="hero">
      <div class="brand" aria-label="HiveLogic">
        <img class="brand-icon" :src="brandIcon" width="56" height="56" alt="" />
        <span class="brand-name">
          <span class="brand-hive">Hive</span><span class="brand-logic">Logic</span>
        </span>
      </div>
      <p class="muted">蜂巢理论</p>
    </header>

    <section class="block">
      <div class="block-head">
        <h2>布局</h2>
      </div>

      <div class="cards">
        <div v-for="item in layouts" :key="item.id" class="card-wrap">
          <button class="card layout" type="button" @click="cloneLayout(item.id)">
            <div class="card-title-row">
              <span class="card-title">{{ item.name }}</span>
              <span v-if="item.starred" class="star" title="已标星">★</span>
            </div>
            <div class="card-meta muted">{{ layoutMeta(item) }}</div>
            <div
              v-if="item.builtIn && item.kind === 'grid' && item.gridLayout !== '1x1'"
              class="badge"
            >
              多图
            </div>
            <div v-else-if="item.builtIn" class="badge">内置</div>
            <div v-else-if="item.kind === 'grid'" class="badge snap">多图</div>
            <div v-else-if="hasContent(item)" class="badge snap">已保存</div>
          </button>

          <button
            v-if="!item.builtIn"
            class="more"
            type="button"
            title="更多"
            @click="openMenu(item.id, $event)"
          >
            ⋯
          </button>

          <div v-if="menuId === item.id" class="menu" @click.stop>
            <button type="button" @click="starLayout(item, $event)">
              {{ item.starred ? '取消标星' : '标星' }}
            </button>
            <button type="button" @click="beginRename(item, $event)">重命名</button>
            <button class="danger" type="button" @click="deleteLayout(item, $event)">删除</button>
          </div>

          <div v-if="renameId === item.id" class="rename" @click.stop>
            <input v-model="renameValue" type="text" @keydown.enter="confirmRename" />
            <button class="primary" type="button" @click="confirmRename">确定</button>
            <button type="button" @click="renameId = null">取消</button>
          </div>
        </div>
      </div>
    </section>

    <section class="block">
      <div class="block-head">
        <h2>启动</h2>
      </div>
      <div class="cards launch">
        <button class="card launch-card" type="button" @click="startChart">
          <div class="card-title">新建图表</div>
          <div class="card-meta muted">
            1×1 · 顶栏可改分割 · {{ tabsStore.DEFAULT_SYMBOL }}
          </div>
        </button>
        <button class="card launch-card" type="button" @click="startGrid('1x2')">
          <div class="card-title">左右双图</div>
          <div class="card-meta muted">1×2 · 默认同步十字线/时间轴</div>
        </button>
        <button class="card launch-card" type="button" @click="startGrid('2x2')">
          <div class="card-title">四宫格</div>
          <div class="card-meta muted">2×2 · 可在工具栏改排列与同步</div>
        </button>
        <button class="card launch-card" type="button" @click="openSettings">
          <div class="card-title">设置</div>
          <div class="card-meta muted">工作区与运行时偏好</div>
        </button>
        <button class="card launch-card" type="button" @click="openScreener">
          <div class="card-title">筛选器</div>
          <div class="card-meta muted">Binance / OKX · 现货与合约</div>
        </button>
        <button
          v-for="item in comingSoon"
          :key="item.id"
          class="card launch-card disabled"
          type="button"
          disabled
        >
          <div class="card-title">{{ item.title }}</div>
          <div class="card-meta muted">{{ item.hint }}</div>
        </button>
      </div>
    </section>
  </section>
</template>

<style scoped>
.newtab {
  height: 100%;
  overflow: auto;
  padding: 28px 32px 40px;
  background:
    radial-gradient(900px 280px at 50% 0%, rgba(55, 148, 255, 0.14), transparent 55%),
    var(--bg-app);
}

.hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  margin-bottom: 8px;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 14px;
  margin: 8px 0 14px;
}

.brand-icon {
  display: block;
  width: 56px;
  height: 56px;
  flex-shrink: 0;
}

.brand-name {
  font-size: 34px;
  font-weight: 700;
  letter-spacing: -0.6px;
  line-height: 1;
}

.brand-hive {
  color: var(--accent);
}

.brand-logic {
  color: var(--text-strong);
}

.hero p {
  margin: 0 0 28px;
  max-width: 42rem;
}

.block {
  margin-bottom: 28px;
}

.block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.block-head h2 {
  margin: 0;
  font-size: 14px;
  color: var(--text-strong);
}

.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 12px;
}

.card-wrap {
  position: relative;
}

.card {
  position: relative;
  width: 100%;
  text-align: left;
  padding: 14px 16px;
  min-height: 88px;
  border: 1px solid var(--border-soft);
  border-radius: 10px;
  background: var(--bg-panel);
}

.card:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--bg-elevated);
}

.card.disabled {
  opacity: 0.45;
  cursor: default;
}

.card-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
  padding-right: 28px;
}

.card-title {
  font-weight: 600;
  color: var(--text-strong);
}

.star {
  color: #e6b422;
  font-size: 12px;
}

.card-meta {
  font-size: 12px;
}

.badge {
  position: absolute;
  top: 10px;
  right: 10px;
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
}

.badge.snap {
  right: 36px;
  background: rgba(137, 209, 133, 0.16);
  color: var(--ok);
}

.more {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 2;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
}

.more:hover {
  background: var(--bg-active);
  color: var(--text-strong);
}

.menu {
  position: absolute;
  top: 36px;
  right: 6px;
  z-index: 3;
  min-width: 120px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-elevated);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.35);
}

.menu button {
  display: block;
  width: 100%;
  text-align: left;
  padding: 7px 8px;
  border: none;
  border-radius: 5px;
  background: transparent;
}

.menu button:hover {
  background: var(--bg-hover);
}

.menu .danger {
  color: var(--danger);
}

.rename {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}

.rename input {
  flex: 1;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-elevated);
}

.rename button {
  height: 28px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--bg-elevated);
}

.rename .primary {
  background: var(--accent);
  border-color: transparent;
  color: #fff;
}
</style>

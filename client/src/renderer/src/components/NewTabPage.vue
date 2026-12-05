<script setup lang="ts">
import { computed, ref } from 'vue'
import { tabsStore } from '../stores/tabs'
import { layoutsStore } from '../stores/layouts'
import { chartStore } from '../stores/chart'

const props = defineProps<{
  tabId: string
}>()

const createName = ref('')
const showSaveForm = ref(false)

const layouts = computed(() => layoutsStore.allLayouts.value)

function startChart(): void {
  tabsStore.launchChartFromNewTab(
    props.tabId,
    tabsStore.DEFAULT_SYMBOL,
    tabsStore.DEFAULT_TIMEFRAME
  )
}

function openSettings(): void {
  tabsStore.openSettingsTab()
}

function cloneLayout(layoutId: string): void {
  // Close this launcher after cloning a fresh chart tab.
  const created = layoutsStore.cloneLayout(layoutId)
  if (created) {
    tabsStore.closeTab(props.tabId)
  }
}

function beginCreateLayout(): void {
  const active = tabsStore.activeTab.value
  const chart =
    active?.kind === 'chart'
      ? active
      : tabsStore.chartTabs.value[0]
  createName.value = chart ? `${chart.symbol} 布局` : '我的布局'
  showSaveForm.value = true
}

function confirmCreateLayout(): void {
  const chart =
    tabsStore.chartTabs.value.find((tab) => tab.id === tabsStore.state.activeTabId) ??
    tabsStore.chartTabs.value[0]
  const symbol = chart?.symbol ?? chartStore.state.symbol ?? tabsStore.DEFAULT_SYMBOL
  const timeframe = chart?.timeframe ?? chartStore.state.timeframe ?? tabsStore.DEFAULT_TIMEFRAME
  layoutsStore.saveLayout({
    name: createName.value,
    symbol,
    timeframe
  })
  showSaveForm.value = false
}

const comingSoon = [
  { id: 'screener', title: '筛选器', hint: '即将推出' },
  { id: 'news', title: '新闻流', hint: '即将推出' },
  { id: 'heatmap', title: '热图', hint: '即将推出' }
]
</script>

<template>
  <section class="newtab">
    <header class="hero">
      <h1>超级图表</h1>
      <p class="muted">选择布局或从下方启动内容，新标签页将显示对应页面。</p>
    </header>

    <section class="block">
      <div class="block-head">
        <h2>布局</h2>
        <button class="link" type="button" @click="beginCreateLayout">+ 创建新布局</button>
      </div>

      <div v-if="showSaveForm" class="save-form">
        <input v-model="createName" type="text" placeholder="布局名称" @keydown.enter="confirmCreateLayout" />
        <button class="primary" type="button" @click="confirmCreateLayout">保存</button>
        <button type="button" @click="showSaveForm = false">取消</button>
      </div>

      <div class="cards">
        <button
          v-for="item in layouts"
          :key="item.id"
          class="card layout"
          type="button"
          @click="cloneLayout(item.id)"
        >
          <div class="card-title">{{ item.name }}</div>
          <div class="card-meta muted">{{ item.symbol }} · {{ item.timeframe }}</div>
          <div v-if="item.builtIn" class="badge">内置</div>
        </button>
      </div>
    </section>

    <section class="block">
      <div class="block-head">
        <h2>启动</h2>
      </div>
      <div class="cards launch">
        <button class="card launch-card" type="button" @click="startChart">
          <div class="card-title">新建图表</div>
          <div class="card-meta muted">单图 · {{ tabsStore.DEFAULT_SYMBOL }} · {{ tabsStore.DEFAULT_TIMEFRAME }}</div>
        </button>
        <button class="card launch-card" type="button" @click="openSettings">
          <div class="card-title">设置</div>
          <div class="card-meta muted">工作区与运行时偏好</div>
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

.hero h1 {
  margin: 0 0 6px;
  font-size: 26px;
  color: var(--text-strong);
}

.hero p {
  margin: 0 0 28px;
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

.link {
  border: none;
  color: var(--accent);
  background: transparent;
}

.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 12px;
}

.card {
  position: relative;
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

.layout {
  border-style: solid;
}

.card-title {
  font-weight: 600;
  color: var(--text-strong);
  margin-bottom: 6px;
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

.save-form {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}

.save-form input {
  flex: 1;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-elevated);
}

.save-form button {
  height: 32px;
  padding: 0 12px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--bg-elevated);
}

.save-form .primary {
  background: var(--accent);
  border-color: transparent;
  color: #fff;
}
</style>

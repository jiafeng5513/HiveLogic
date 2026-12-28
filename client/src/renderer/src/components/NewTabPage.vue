<script setup lang="ts">
import { tabsStore } from '../stores/tabs'
import brandIcon from '../assets/brand/icon.svg'

const props = defineProps<{
  tabId: string
}>()

function startChart(): void {
  tabsStore.launchChartFromNewTab(
    props.tabId,
    tabsStore.DEFAULT_SYMBOL,
    tabsStore.DEFAULT_TIMEFRAME
  )
}

function openSettings(): void {
  tabsStore.openSettingsTab({ replaceTabId: props.tabId })
}

function openScreener(): void {
  tabsStore.openScreenerTab({ replaceTabId: props.tabId })
}

const comingSoon = [
  { id: 'news', title: '新闻流', hint: '即将推出' },
  { id: 'heatmap', title: '热图', hint: '即将推出' }
]
</script>

<template>
  <section class="newtab">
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
        <h2>启动</h2>
      </div>
      <div class="cards">
        <button class="card" type="button" @click="startChart">
          <div class="card-title">新建图表</div>
          <div class="card-meta muted">
            1×1 · 顶栏可改分割 · {{ tabsStore.DEFAULT_SYMBOL }}
          </div>
        </button>
        <button class="card" type="button" @click="openScreener">
          <div class="card-title">筛选器</div>
          <div class="card-meta muted">Binance / OKX · 现货与合约</div>
        </button>
        <button class="card" type="button" @click="tabsStore.openLearning(tabId)">
          <div class="card-title">教学</div>
          <div class="card-meta muted">离线教材 · 在图表中练习读懂 K 线</div>
        </button>
        <button class="card" type="button" @click="openSettings">
          <div class="card-title">设置</div>
          <div class="card-meta muted">工作区与运行时偏好</div>
        </button>
        <button
          v-for="item in comingSoon"
          :key="item.id"
          class="card disabled"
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

.card-title {
  font-weight: 600;
  color: var(--text-strong);
  margin-bottom: 6px;
}

.card-meta {
  font-size: 12px;
}

.muted {
  color: var(--text-muted);
}
</style>

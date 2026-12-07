<script setup lang="ts">
import WelcomeTitleBar from './WelcomeTitleBar.vue'
import { workspaceStore } from '../stores/workspace'
import { layoutStore } from '../stores/layout'
import brandIcon from '../assets/brand/icon.svg'

async function openExisting(): Promise<void> {
  const ok = await workspaceStore.pickOpen()
  if (ok) layoutStore.appendLog(`打开工作区: ${workspaceStore.state.current?.path}`)
}

async function createNew(): Promise<void> {
  const ok = await workspaceStore.pickCreate()
  if (ok) layoutStore.appendLog(`创建工作区: ${workspaceStore.state.current?.path}`)
}

async function openRecent(path: string, name: string): Promise<void> {
  await workspaceStore.openWorkspace({ path, name })
  layoutStore.appendLog(`恢复工作区: ${path}`)
}
</script>

<template>
  <div class="welcome">
    <WelcomeTitleBar />
    <div class="welcome-body">
    <div class="welcome-card">
      <div class="brand">
        <img class="brand-icon" :src="brandIcon" width="48" height="48" alt="" />
        <span class="brand-name" aria-label="HiveLogic">
          <span class="brand-hive">Hive</span><span class="brand-logic">Logic</span>
        </span>
      </div>
      <p class="tagline">本地交易工作台 · TradeCanvas 图表 · Python 指标运行时（后续）</p>
      <div class="actions">
        <button class="primary" type="button" @click="openExisting">打开工作区</button>
        <button class="ghost" type="button" @click="createNew">新建工作区</button>
      </div>
      <div v-if="workspaceStore.state.recent.length" class="recent">
        <div class="recent-title">最近</div>
        <button
          v-for="item in workspaceStore.state.recent"
          :key="item.path"
          class="recent-item"
          type="button"
          @click="openRecent(item.path, item.name)"
        >
          <span>{{ item.name }}</span>
          <span class="muted path">{{ item.path }}</span>
        </button>
      </div>
    </div>
    </div>
  </div>
</template>

<style scoped>
.welcome {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background:
    radial-gradient(1200px 500px at 50% -10%, rgba(55, 148, 255, 0.18), transparent 60%),
    linear-gradient(180deg, #1b1b1b, #121212);
}

.welcome-body {
  flex: 1;
  display: grid;
  place-items: center;
  min-height: 0;
}

.welcome-card {
  width: min(520px, 92vw);
  padding: 36px 32px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: rgba(37, 37, 38, 0.92);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
}

.brand-icon {
  width: 48px;
  height: 48px;
  flex-shrink: 0;
  border-radius: 8px;
}

.brand-name {
  font-size: 28px;
  font-weight: 650;
  letter-spacing: 0.02em;
  line-height: 1;
}

.brand-hive {
  color: var(--accent);
}

.brand-logic {
  color: var(--text-strong);
}

.tagline {
  margin: 10px 0 24px;
  color: var(--text-muted);
  line-height: 1.5;
}

.actions {
  display: flex;
  gap: 10px;
}

.actions button {
  padding: 8px 14px;
  border-radius: 6px;
}

.recent {
  margin-top: 28px;
  border-top: 1px solid var(--border-soft);
  padding-top: 16px;
}

.recent-title {
  margin-bottom: 8px;
  color: var(--text-muted);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.recent-item {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 8px 10px;
  margin-bottom: 4px;
  border-radius: 6px;
  text-align: left;
}

.path {
  font-size: 11px;
  font-family: var(--font-mono);
}
</style>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Splitpanes, Pane } from 'splitpanes'
import { chartStore } from '../stores/chart'
import { workspaceStore } from '../stores/workspace'
import { layoutStore, type LeftUpperTab } from '../stores/layout'
import { tabsStore } from '../stores/tabs'
import { schedulePythonRecalculate } from '../python/orchestrator'
import WorkspaceTree from './WorkspaceTree.vue'

const activeSymbol = computed(() => tabsStore.activeChartSymbol.value)
const upperTabs: { id: LeftUpperTab; label: string }[] = [
  { id: 'indicators', label: '指标' },
  { id: 'strategies', label: '策略' },
  { id: 'workspace', label: '工作区' }
]

/** Upper/lower split percent for left dock. */
const upperSize = ref(62)

function selectSymbol(symbol: string): void {
  chartStore.setSymbol(symbol)
  tabsStore.openChartTab(symbol, { focus: true })
}

function selectIndicator(path: string): void {
  workspaceStore.setActiveIndicator(path)
  layoutStore.setMode('code')
  layoutStore.focusIdeEditor()
  schedulePythonRecalculate('select-indicator', 200)
}

function selectStrategy(path: string): void {
  workspaceStore.openEditorFile(path)
  layoutStore.setMode('code')
  layoutStore.focusIdeEditor()
}

function openTreeFileSafe(path: string): void {
  const n = path.replace(/\\/g, '/').toLowerCase()
  workspaceStore.openEditorFile(path)
  layoutStore.setMode('code')
  layoutStore.focusIdeEditor()
  if (n.endsWith('.py') && n.includes('/indicators/')) {
    schedulePythonRecalculate('select-indicator', 200)
  }
}

function onSplit(panes: { size: number }[]): void {
  if (panes[0]?.size != null) upperSize.value = panes[0].size
}

watch(
  () => workspaceStore.state.current?.path,
  () => {
    void workspaceStore.refreshWorkspaceLists()
  }
)
</script>

<template>
  <aside class="panel left">
    <Splitpanes horizontal class="left-split" @resized="onSplit">
      <Pane :size="upperSize" :min-size="28">
        <div class="upper">
          <div class="panel-header">
            <div class="tabs">
              <button
                v-for="t in upperTabs"
                :key="t.id"
                class="tab"
                type="button"
                :class="{ active: layoutStore.state.leftTab === t.id }"
                @click="layoutStore.setLeftTab(t.id)"
              >
                {{ t.label }}
              </button>
            </div>
          </div>

          <ul v-if="layoutStore.state.leftTab === 'indicators'" class="list upper-list">
            <li v-if="!workspaceStore.state.indicators.length" class="muted empty">暂无指标文件</li>
            <li
              v-for="file in workspaceStore.state.indicators"
              :key="file.path"
              class="list-item"
              :class="{ active: file.path === workspaceStore.state.activeIndicatorPath }"
              @click="selectIndicator(file.path)"
            >
              {{ file.name }}
            </li>
          </ul>

          <ul v-else-if="layoutStore.state.leftTab === 'strategies'" class="list upper-list">
            <li v-if="!workspaceStore.state.strategies.length" class="muted empty">
              暂无策略文件（strategies/）
            </li>
            <li
              v-for="file in workspaceStore.state.strategies"
              :key="file.path"
              class="list-item"
              :class="{ active: file.path === workspaceStore.state.activeEditorPath }"
              @click="selectStrategy(file.path)"
            >
              {{ file.name }}
            </li>
          </ul>

          <div v-else class="tree-host">
            <div v-if="!workspaceStore.state.current" class="muted empty">未打开工作区</div>
            <WorkspaceTree
              v-else
              :nodes="workspaceStore.state.workspaceTree"
              :active-path="workspaceStore.state.activeEditorPath"
              @open-file="openTreeFileSafe"
            />
          </div>
        </div>
      </Pane>

      <Pane :size="100 - upperSize" :min-size="18">
        <div class="lower">
          <div class="panel-header lower-header">自选</div>
          <ul class="list lower-list">
            <li
              v-for="symbol in chartStore.state.watchlist"
              :key="symbol"
              class="list-item"
              :class="{ active: symbol === activeSymbol }"
              @click="selectSymbol(symbol)"
            >
              {{ symbol }}
            </li>
          </ul>
        </div>
      </Pane>
    </Splitpanes>
  </aside>
</template>

<style scoped>
.left {
  height: 100%;
  border: none;
  border-right: 1px solid var(--border-soft);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.left-split {
  height: 100%;
}

.upper,
.lower {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.lower {
  border-top: 1px solid var(--border-soft);
}

.lower-header {
  text-transform: none;
  letter-spacing: 0;
}

.upper-list,
.lower-list {
  flex: 1;
  height: auto;
  min-height: 0;
}

.tree-host {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.empty {
  padding: 12px 8px;
}
</style>

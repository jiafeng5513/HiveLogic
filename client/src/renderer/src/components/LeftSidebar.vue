<script setup lang="ts">
import { computed } from 'vue'
import { chartStore } from '../stores/chart'
import { workspaceStore } from '../stores/workspace'
import { layoutStore } from '../stores/layout'
import { tabsStore } from '../stores/tabs'
import { schedulePythonRecalculate } from '../python/orchestrator'

const activeSymbol = computed(() => tabsStore.activeChartSymbol.value)

function selectSymbol(symbol: string): void {
  chartStore.setSymbol(symbol)
  tabsStore.openChartTab(symbol, { focus: true })
}

function selectIndicator(path: string): void {
  workspaceStore.setActiveIndicator(path)
  layoutStore.setBottomTab('editor')
  schedulePythonRecalculate('select-indicator', 200)
}
</script>

<template>
  <aside class="panel left">
    <div class="panel-header">
      <div class="tabs">
        <button
          class="tab"
          :class="{ active: layoutStore.state.leftTab === 'watchlist' }"
          type="button"
          @click="layoutStore.setLeftTab('watchlist')"
        >
          自选
        </button>
        <button
          class="tab"
          :class="{ active: layoutStore.state.leftTab === 'indicators' }"
          type="button"
          @click="layoutStore.setLeftTab('indicators')"
        >
          指标
        </button>
      </div>
    </div>

    <ul v-if="layoutStore.state.leftTab === 'watchlist'" class="list">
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

    <ul v-else class="list">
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
  </aside>
</template>

<style scoped>
.left {
  height: 100%;
  border: none;
  border-right: 1px solid var(--border-soft);
}

.empty {
  padding: 12px 8px;
}
</style>

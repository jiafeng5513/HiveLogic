<script setup lang="ts">
import { computed } from 'vue'
import { Splitpanes, Pane } from 'splitpanes'
import WorkbenchChrome from './WorkbenchChrome.vue'
import LeftSidebar from './LeftSidebar.vue'
import GridChartPanel from './GridChartPanel.vue'
import SettingsTab from './SettingsTab.vue'
import NewTabPage from './NewTabPage.vue'
import IdeDock from './IdeDock.vue'
import StatusBar from './StatusBar.vue'
import { layoutStore } from '../stores/layout'
import { tabsStore } from '../stores/tabs'

const activeKind = computed(() => tabsStore.activeTab.value?.kind ?? null)
const activeNewTabId = computed(() =>
  tabsStore.activeTab.value?.kind === 'newtab' ? tabsStore.activeTab.value.id : null
)

function onMidResize(panes: { size: number }[]): void {
  if (!panes?.length) return
  const patch: { leftSize?: number; rightSize?: number } = {}
  if (layoutStore.state.leftOpen) {
    patch.leftSize = panes[0]?.size
  }
  if (layoutStore.state.rightOpen) {
    patch.rightSize = panes[panes.length - 1]?.size
  }
  layoutStore.setPaneSizes(patch)
}

const centerSize = computed(() => {
  let used = 0
  if (layoutStore.state.leftOpen) used += layoutStore.state.leftSize
  if (layoutStore.state.rightOpen) used += layoutStore.state.rightSize
  return Math.max(30, 100 - used)
})
</script>

<template>
  <div class="workbench">
    <WorkbenchChrome />
    <div class="body">
      <Splitpanes class="mid-split" @resized="onMidResize">
        <Pane v-if="layoutStore.state.leftOpen" :size="layoutStore.state.leftSize" :min-size="10">
          <LeftSidebar />
        </Pane>

        <Pane :size="centerSize" :min-size="30">
          <div class="tab-stage">
            <div v-show="activeKind === 'settings'" class="stage-layer">
              <SettingsTab />
            </div>
            <div v-if="activeNewTabId" v-show="activeKind === 'newtab'" class="stage-layer">
              <NewTabPage :tab-id="activeNewTabId" />
            </div>
            <template v-for="tab in tabsStore.chartTabs.value" :key="tab.id">
              <div
                v-if="tabsStore.isChartAlive(tab.id)"
                v-show="activeKind === 'chart' && tab.id === tabsStore.state.activeTabId"
                class="stage-layer"
              >
                <GridChartPanel
                  :tab-id="tab.id"
                  :symbol="tab.symbol"
                  :timeframe="tab.timeframe"
                  :grid-layout="tab.gridLayout || '1x1'"
                  :layout-id="tab.layoutId"
                  :active="tab.id === tabsStore.state.activeTabId"
                />
              </div>
            </template>
          </div>
        </Pane>

        <Pane v-if="layoutStore.state.rightOpen" :size="layoutStore.state.rightSize" :min-size="22">
          <IdeDock />
        </Pane>
      </Splitpanes>
    </div>
    <StatusBar />
  </div>
</template>

<style scoped>
.workbench {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
}

.body {
  flex: 1;
  min-height: 0;
}

.mid-split {
  height: 100%;
}

.tab-stage {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

.stage-layer {
  position: absolute;
  inset: 0;
}
</style>

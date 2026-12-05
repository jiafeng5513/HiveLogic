<script setup lang="ts">
import { computed } from 'vue'
import { Splitpanes, Pane } from 'splitpanes'
import WorkbenchChrome from './WorkbenchChrome.vue'
import LeftSidebar from './LeftSidebar.vue'
import GridChartPanel from './GridChartPanel.vue'
import SettingsTab from './SettingsTab.vue'
import NewTabPage from './NewTabPage.vue'
import ParamsPanel from './ParamsPanel.vue'
import EditorPanel from './EditorPanel.vue'
import StatusBar from './StatusBar.vue'
import { chartStore } from '../stores/chart'
import { tabsStore } from '../stores/tabs'

const activeKind = computed(() => tabsStore.activeTab.value?.kind ?? null)
const activeNewTabId = computed(() =>
  tabsStore.activeTab.value?.kind === 'newtab' ? tabsStore.activeTab.value.id : null
)

function onVerticalResize(panes: { size: number }[]): void {
  if (!panes?.length) return
  chartStore.setPaneSizes({
    leftSize: panes[0]?.size,
    rightSize: chartStore.state.rightPanelOpen ? panes[panes.length - 1]?.size : undefined
  })
}

function onHorizontalResize(panes: { size: number }[]): void {
  if (panes.length >= 2) {
    chartStore.setPaneSizes({ bottomSize: panes[1]?.size })
  }
}
</script>

<template>
  <div class="workbench">
    <WorkbenchChrome />
    <div class="body">
      <Splitpanes horizontal class="main-split" @resized="onHorizontalResize">
        <Pane :size="100 - chartStore.state.bottomSize" :min-size="35">
          <Splitpanes class="mid-split" @resized="onVerticalResize">
            <Pane :size="chartStore.state.leftSize" :min-size="12">
              <LeftSidebar />
            </Pane>
            <Pane
              :size="
                chartStore.state.rightPanelOpen
                  ? 100 - chartStore.state.leftSize - chartStore.state.rightSize
                  : 100 - chartStore.state.leftSize
              "
              :min-size="30"
            >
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
            <Pane
              v-if="chartStore.state.rightPanelOpen"
              :size="chartStore.state.rightSize"
              :min-size="12"
            >
              <ParamsPanel />
            </Pane>
          </Splitpanes>
        </Pane>
        <Pane :size="chartStore.state.bottomSize" :min-size="16">
          <EditorPanel />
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

.main-split,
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

<script setup lang="ts">
import { Splitpanes, Pane } from 'splitpanes'
import TopBar from './TopBar.vue'
import LeftSidebar from './LeftSidebar.vue'
import ChartPanel from './ChartPanel.vue'
import ParamsPanel from './ParamsPanel.vue'
import EditorPanel from './EditorPanel.vue'
import StatusBar from './StatusBar.vue'
import { chartStore } from '../stores/chart'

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
    <TopBar />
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
              <ChartPanel />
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
</style>

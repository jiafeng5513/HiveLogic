<script setup lang="ts">
import { problemShortcut } from '../composables/problemNavigation'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Splitpanes, Pane } from 'splitpanes'
import { editorExpanded } from './dock/placement'
import { changeEditorLayout } from '../composables/editorLayout'
import GlobalMenu from './GlobalMenu.vue'
import DropTarget from './dock/DropTarget.vue'
import DockSurfaces from './dock/DockSurfaces.vue'
import BottomDock from './dock/BottomDock.vue'
import TabBar from './TabBar.vue'
import PanelToggle from './PanelToggle.vue'
import LeftSidebar from './LeftSidebar.vue'
import GridChartPanel from './GridChartPanel.vue'
import SettingsTab from './SettingsTab.vue'
import NewTabPage from './NewTabPage.vue'
import ScreenerPage from './ScreenerPage.vue'
import IdeDock from './IdeDock.vue'
import StatusBar from './StatusBar.vue'
import WindowControls from './WindowControls.vue'
import { layoutStore } from '../stores/layout'
import { tabsStore } from '../stores/tabs'
import { useWindowChrome } from '../composables/useWindowChrome'
import {
  paneSizesFromSplitpanesEvent,
  type SplitpanesResizePayload
} from '../utils/splitpanesEvent'

const { chrome } = useWindowChrome()

onMounted(() => window.addEventListener('keydown', problemShortcut, true))
onUnmounted(() => window.removeEventListener('keydown', problemShortcut, true))

function editorShortcut(event: KeyboardEvent) {
  const primary = (event.code === 'KeyE' || event.key.toLowerCase() === 'e') && (event.metaKey || event.ctrlKey) && event.altKey && !event.shiftKey
  const alternate = (event.code === 'F11' || event.key === 'F11') && event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey
  if ((!primary && !alternate) || event.isComposing || event.getModifierState('AltGraph') ||
    document.querySelector('dialog[open]')) return
  event.preventDefault()
  event.stopPropagation()
  if (!event.repeat) void changeEditorLayout()
}
onMounted(() => window.addEventListener('keydown', editorShortcut, true))
onUnmounted(() => window.removeEventListener('keydown', editorShortcut, true))

const activeKind = computed(() => tabsStore.activeTab.value?.kind ?? null)
const screenerAlive = ref(false)
watch(
  activeKind,
  (kind) => {
    if (kind === 'screener') screenerAlive.value = true
  },
  { immediate: true }
)
const activeNewTabId = computed(() =>
  tabsStore.activeTab.value?.kind === 'newtab' ? tabsStore.activeTab.value.id : null
)

const showCenterControls = computed(
  () => !chrome.usesNativeControls && !layoutStore.state.rightOpen
)

function onMidResize(payload: SplitpanesResizePayload): void {
  const sizes = paneSizesFromSplitpanesEvent(payload)
  if (!sizes.length) return
  const patch: { leftSize?: number; rightSize?: number } = {}
  if (layoutStore.state.leftOpen) {
    patch.leftSize = sizes[0]
  }
  if (layoutStore.state.rightOpen) {
    patch.rightSize = sizes[sizes.length - 1]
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
    <div class="content">
    <div class="body" :inert="editorExpanded" :class="{ covered: editorExpanded }">
      <Splitpanes class="mid-split" @resized="onMidResize">
        <Pane v-if="layoutStore.state.leftOpen" :size="layoutStore.state.leftSize" :min-size="10">
          <div class="col left-col">
            <div
              class="col-chrome left-chrome"
              :style="{ paddingLeft: `max(8px, ${chrome.leftInset}px)` }"
            >
              <div class="drag-fill" aria-hidden="true" />
              <div class="chrome-inner">
                <GlobalMenu />
                <PanelToggle
                  side="left"
                  :open="true"
                  @click="layoutStore.toggleLeft()"
                />
                <div class="drag-rest" aria-hidden="true" />
              </div>
            </div>
            <div class="col-body">
              <LeftSidebar />
            </div>
          </div>
        </Pane>

        <Pane :size="centerSize" :min-size="30">
          <div class="col center-col">
            <DropTarget zone="main" />
            <DropTarget zone="bottom" />
            <div
              class="col-chrome center-chrome"
              :style="{
                paddingLeft: layoutStore.state.leftOpen ? '0' : `max(8px, ${chrome.leftInset}px)`,
                paddingRight: showCenterControls ? '0' : undefined
              }"
              :class="{ 'flush-caps': showCenterControls }"
            >
              <div class="drag-fill" aria-hidden="true" />
              <div class="chrome-inner">
                <PanelToggle
                  v-if="!layoutStore.state.leftOpen"
                  side="left"
                  :open="false"
                  @click="layoutStore.toggleLeft()"
                />
                <TabBar />
                <PanelToggle
                  v-if="!layoutStore.state.rightOpen"
                  side="right"
                  :open="false"
                  @click="layoutStore.toggleRight()"
                />
                <WindowControls v-if="showCenterControls" />
              </div>
            </div>
            <BottomDock>
              <div class="col-body tab-stage">
                <div v-show="activeKind === 'settings'" class="stage-layer">
                  <SettingsTab />
                </div>
                <div v-if="activeNewTabId" v-show="activeKind === 'newtab'" class="stage-layer">
                  <NewTabPage :tab-id="activeNewTabId" />
                </div>
                <div v-if="screenerAlive" v-show="activeKind === 'screener'" class="stage-layer">
                  <ScreenerPage />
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
                      :exchange="tab.exchange || 'binance'"
                      :product="tab.product || tab.market || 'spot'"
                      :timeframe="tab.timeframe"
                      :grid-layout="tab.gridLayout || '1x1'"
                      :layout-id="tab.layoutId"
                      :active="tab.id === tabsStore.state.activeTabId"
                    />
                  </div>
                </template>
              </div>
            </BottomDock>
          </div>
        </Pane>

        <Pane v-if="layoutStore.state.rightOpen" :size="layoutStore.state.rightSize" :min-size="22">
          <IdeDock v-if="!editorExpanded" />
        </Pane>
      </Splitpanes>
    </div>
    <IdeDock v-if="editorExpanded" class="expanded-ide" />
    <DropTarget v-else zone="right" />
    </div>
    <DockSurfaces />
    <StatusBar />
  </div>
</template>

<style scoped>
.workbench, .center-col { position: relative }
.workbench {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
}

.content { flex: 1; min-height: 0; position: relative; display: flex; flex-direction: column }
.body.covered { visibility: hidden }
.expanded-ide { position: absolute; inset: 0; z-index: 10; height: 100% }
.body {
  flex: 1;
  min-height: 0;
}

.mid-split {
  height: 100%;
}

.col {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--bg-panel);
}

.col-chrome {
  position: relative;
  height: var(--topbar-h);
  min-height: var(--topbar-h);
  flex-shrink: 0;
  border-bottom: 1px solid var(--border-soft);
  background: var(--bg-panel);
  user-select: none;
}

.drag-fill {
  position: absolute;
  inset: 0;
  -webkit-app-region: drag;
}

.chrome-inner {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 100%;
  min-width: 0;
  padding-right: 4px;
}

.col-chrome.flush-caps .chrome-inner {
  padding-right: 0;
  gap: 2px;
}

.drag-rest {
  flex: 1 1 auto;
  min-width: 8px;
  height: 100%;
  -webkit-app-region: drag;
}

.left-col {
  border-right: none;
}

.center-col {
  background: var(--bg-app);
}

.col-body {
  flex: 1;
  min-height: 0;
  min-width: 0;
}

.tab-stage {
  position: relative;
}

.stage-layer {
  position: absolute;
  inset: 0;
}
</style>

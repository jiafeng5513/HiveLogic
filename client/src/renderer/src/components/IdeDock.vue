<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Splitpanes, Pane } from 'splitpanes'
import CodeEditor from './CodeEditor.vue'
import LogsPane from './LogsPane.vue'
import ParamsPanel from './ParamsPanel.vue'
import AgentPanel from './AgentPanel.vue'
import { layoutStore, type IdeUpperTab } from '../stores/layout'
import { workspaceStore } from '../stores/workspace'

const plusOpen = ref(false)
const plusRoot = ref<HTMLElement | null>(null)

const upperSize = computed(() => layoutStore.state.ideUpperSize)
const lowerSize = computed(() => 100 - layoutStore.state.ideUpperSize)

type PlusItem = {
  id: IdeUpperTab | 'logs' | 'browser' | 'canvas'
  label: string
  disabled?: boolean
}

const plusItems: PlusItem[] = [
  { id: 'editor', label: '文件' },
  { id: 'params', label: '参数' },
  { id: 'logs', label: '日志' },
  { id: 'agent', label: 'Agent' },
  { id: 'browser', label: '浏览器', disabled: true },
  { id: 'canvas', label: '画布', disabled: true }
]

function onSplit(panes: { size: number }[]): void {
  if (panes[0]?.size != null) {
    layoutStore.setPaneSizes({ ideUpperSize: panes[0].size })
  }
}

function selectFileTab(path: string): void {
  workspaceStore.openEditorFile(path)
  layoutStore.setIdeUpperTab('editor')
}

function closeFileTab(path: string): void {
  workspaceStore.closeEditorTab(path)
}

function selectUpper(tab: IdeUpperTab): void {
  layoutStore.setIdeUpperTab(tab)
}

function togglePlus(): void {
  plusOpen.value = !plusOpen.value
}

function closePlus(): void {
  plusOpen.value = false
}

function onPlusPick(item: PlusItem): void {
  if (item.disabled) return
  closePlus()
  if (item.id === 'logs') {
    layoutStore.focusIdeLogs()
    return
  }
  if (item.id === 'editor') {
    if (!workspaceStore.state.activeEditorPath && workspaceStore.state.indicators[0]) {
      workspaceStore.openEditorFile(workspaceStore.state.indicators[0].path)
    }
    layoutStore.focusIdeEditor()
    return
  }
  layoutStore.setIdeUpperTab(item.id)
}

function onDocClick(event: MouseEvent): void {
  if (!plusOpen.value || !plusRoot.value) return
  if (!plusRoot.value.contains(event.target as Node)) closePlus()
}

onMounted(() => document.addEventListener('mousedown', onDocClick))
onBeforeUnmount(() => document.removeEventListener('mousedown', onDocClick))
</script>

<template>
  <aside class="ide-dock">
    <Splitpanes horizontal class="ide-split" @resized="onSplit">
      <Pane :size="upperSize" :min-size="28">
        <div class="upper">
          <div class="tab-row">
            <div class="tabs">
              <button
                v-for="path in workspaceStore.state.editorTabs"
                :key="path"
                type="button"
                class="tab file-tab"
                :class="{
                  active:
                    layoutStore.state.ideUpperTab === 'editor' &&
                    path === workspaceStore.state.activeEditorPath
                }"
                :title="path"
                @click="selectFileTab(path)"
              >
                <span class="tab-label">{{ workspaceStore.editorTabLabel(path) }}</span>
                <span class="tab-close" title="关闭" @click.stop="closeFileTab(path)">×</span>
              </button>
              <button
                type="button"
                class="tab"
                :class="{ active: layoutStore.state.ideUpperTab === 'params' }"
                @click="selectUpper('params')"
              >
                参数
              </button>
              <button
                type="button"
                class="tab"
                :class="{ active: layoutStore.state.ideUpperTab === 'agent' }"
                @click="selectUpper('agent')"
              >
                Agent
              </button>
            </div>
            <div ref="plusRoot" class="plus-wrap">
              <button
                type="button"
                class="plus-btn"
                title="新建面板"
                aria-label="新建面板"
                @click="togglePlus"
              >
                +
              </button>
              <div v-if="plusOpen" class="plus-menu" role="menu">
                <button
                  v-for="item in plusItems"
                  :key="item.id"
                  type="button"
                  role="menuitem"
                  :disabled="item.disabled"
                  @click="onPlusPick(item)"
                >
                  {{ item.label }}
                </button>
              </div>
            </div>
          </div>
          <div class="upper-body">
            <CodeEditor v-show="layoutStore.state.ideUpperTab === 'editor'" />
            <ParamsPanel v-show="layoutStore.state.ideUpperTab === 'params'" embedded />
            <AgentPanel v-show="layoutStore.state.ideUpperTab === 'agent'" />
          </div>
        </div>
      </Pane>
      <Pane :size="lowerSize" :min-size="16">
        <div class="lower">
          <div class="lower-header">
            <span class="lower-tab active">日志</span>
          </div>
          <div class="lower-body">
            <LogsPane />
          </div>
        </div>
      </Pane>
    </Splitpanes>
  </aside>
</template>

<style scoped>
.ide-dock {
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--border-soft);
  background: var(--bg-panel);
}

.ide-split {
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
  background: #161616;
}

.tab-row {
  display: flex;
  align-items: stretch;
  gap: 4px;
  padding: 4px 6px 0;
  border-bottom: 1px solid var(--border-soft);
  flex-shrink: 0;
  min-width: 0;
}

.tabs {
  display: flex;
  align-items: stretch;
  gap: 2px;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
}

.tab {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: 6px 6px 0 0;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  flex-shrink: 0;
}

.file-tab {
  max-width: 140px;
  padding-right: 6px;
}

.tab-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tab-close {
  display: inline-flex;
  width: 14px;
  height: 14px;
  align-items: center;
  justify-content: center;
  border-radius: 3px;
  opacity: 0.5;
  font-size: 13px;
  line-height: 1;
}

.tab-close:hover {
  opacity: 1;
  background: var(--bg-active);
}

.tab:hover {
  color: var(--text);
  background: var(--bg-hover);
}

.tab.active {
  color: var(--text-strong);
  background: var(--bg-elevated);
}

.plus-wrap {
  position: relative;
  flex-shrink: 0;
  padding-bottom: 2px;
}

.plus-btn {
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font-size: 16px;
  line-height: 1;
}

.plus-btn:hover {
  color: var(--text-strong);
  background: var(--bg-hover);
}

.plus-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 30;
  min-width: 140px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-elevated);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.4);
}

.plus-menu button {
  display: block;
  width: 100%;
  text-align: left;
  padding: 7px 10px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text);
  font-size: 12px;
}

.plus-menu button:hover:not(:disabled) {
  background: var(--bg-hover);
}

.plus-menu button:disabled {
  opacity: 0.4;
  cursor: default;
}

.upper-body,
.lower-body {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.lower-header {
  display: flex;
  align-items: center;
  padding: 4px 8px 0;
  flex-shrink: 0;
  border-bottom: 1px solid var(--border-soft);
}

.lower-tab {
  height: 24px;
  padding: 0 8px;
  border-radius: 5px 5px 0 0;
  font-size: 11px;
  color: var(--text-muted);
}

.lower-tab.active {
  color: var(--text-strong);
  background: #1a1a1a;
}
</style>

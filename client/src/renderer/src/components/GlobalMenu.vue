<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { changeEditorLayout } from '../composables/editorLayout'
import { history, picker } from '../stores/editorNavigation'
import { formatShortcut } from '../stores/shortcuts'
import { saveAll, saveFile, hasChanges, modified } from '../stores/editorDocuments'
import { workspaceStore } from '../stores/workspace'
import { tabsStore } from '../stores/tabs'
import { layoutStore, type WorkbenchMode } from '../stores/layout'
import { leftDockStore } from '../stores/leftDock'
import brandIcon from '../assets/brand/icon.svg'

const open = ref(false)
const root = ref<HTMLElement | null>(null)

function toggle(): void {
  open.value = !open.value
}

function close(): void {
  open.value = false
}

async function openWorkspace(): Promise<void> {
  close()
  await workspaceStore.pickOpen()
}

async function createWorkspace(): Promise<void> {
  close()
  await workspaceStore.pickCreate()
}

function openSettings(): void {
  close()
  tabsStore.openSettingsTab()
}

function toggleParams(): void {
  close()
  layoutStore.toggleParamsPanel()
}

const paramsOpen = () => layoutStore.state.leftOpen && leftDockStore.hasBuiltin('params')

function setMode(mode: WorkbenchMode): void {
  close()
  layoutStore.setMode(mode)
}

function onDocClick(event: MouseEvent): void {
  if (!open.value || !root.value) return
  if (!root.value.contains(event.target as Node)) close()
}

onMounted(() => document.addEventListener('mousedown', onDocClick))
onBeforeUnmount(() => document.removeEventListener('mousedown', onDocClick))
</script>

<template>
  <div ref="root" class="global-menu">
    <button
      class="trigger"
      type="button"
      :title="workspaceStore.workspacePath.value || '全局菜单'"
      aria-label="全局菜单"
      @click="toggle"
    >
      <img class="trigger-icon" :src="brandIcon" width="22" height="22" alt="" />
    </button>
    <div v-if="open" class="dropdown" role="menu">
      <div class="workspace-label muted">{{ workspaceStore.workspaceName.value }}</div>
      <button type="button" role="menuitem" @click="openWorkspace">打开工作区…</button>
      <button type="button" role="menuitem" @click="createWorkspace">新建工作区…</button>
      <div class="sep" />
      <button type="button" role="menuitem" :disabled="!modified(workspaceStore.state.activeEditorPath || '')"
        @click="close(); saveFile(workspaceStore.state.activeEditorPath)">保存当前文件</button>
      <button type="button" role="menuitem" :disabled="!hasChanges()" @click="close(); saveAll()">全部保存</button>
      <div class="sep" />
      <button role="menuitem" @click="close(); picker = 'files'">快速打开…　{{ formatShortcut('quickOpen') }}</button>
      <button role="menuitem" @click="close(); picker = 'text'">工作区搜索…　{{ formatShortcut('workspaceSearch') }}</button>
      <button role="menuitem" :disabled="!history.back.value.length" @click="close(); workspaceStore.go('back')">后退　{{ formatShortcut('navBack') }}</button>
      <button role="menuitem" :disabled="!history.forward.value.length" @click="close(); workspaceStore.go('forward')">前进　{{ formatShortcut('navForward') }}</button>
      <div class="sep" />
      <div class="section-label muted">布局模式</div>
      <button role="menuitem" @mousedown.prevent @click="close(); changeEditorLayout()">最大化编辑工作区</button>
      <button role="menuitem" @mousedown.prevent @click="close(); changeEditorLayout(true)">重置右栏布局</button>
      <button
        type="button"
        role="menuitem"
        :class="{ checked: layoutStore.state.mode === 'watch' }"
        @click="setMode('watch')"
      >
        盯盘 · 收起 IDE
      </button>
      <button
        type="button"
        role="menuitem"
        :class="{ checked: layoutStore.state.mode === 'code' }"
        @click="setMode('code')"
      >
        编码 · 右侧 IDE
      </button>
      <button
        type="button"
        role="menuitem"
        :class="{ checked: layoutStore.state.mode === 'agent' }"
        @click="setMode('agent')"
      >
        Agent · 右侧对话
      </button>
      <div class="sep" />
      <button type="button" role="menuitem" @click="openSettings">设置</button>
      <button type="button" role="menuitem" @click="toggleParams">
        {{ paramsOpen() ? '收起参数面板' : '打开参数面板' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.global-menu {
  position: relative;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}

.trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  -webkit-app-region: no-drag;
}

.trigger:hover {
  border-color: var(--border);
  background: var(--bg-hover);
}

.trigger-icon {
  width: 22px;
  height: 22px;
  border-radius: 4px;
  display: block;
}

.dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 40;
  min-width: 220px;
  max-height: calc(100vh - 75px);
  overflow: auto;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-elevated);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.45);
  -webkit-app-region: no-drag;
}

.workspace-label,
.section-label {
  padding: 6px 8px 4px;
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dropdown button {
  display: block;
  width: 100%;
  text-align: left;
  padding: 7px 8px;
  border-radius: 5px;
  border: none;
}

.dropdown button:hover:not(:disabled) {
  background: var(--bg-hover);
}

.dropdown button.checked {
  color: var(--text-strong);
  background: var(--bg-hover);
}

.dropdown button:disabled {
  opacity: 0.4;
  cursor: default;
}

.sep {
  height: 1px;
  margin: 4px 2px;
  background: var(--border-soft);
}
</style>

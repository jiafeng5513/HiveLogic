<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as monaco from 'monaco-editor'
import { workspaceStore } from '../stores/workspace'
import { layoutStore } from '../stores/layout'
import { recalculateActivePythonIndicator } from '../python/orchestrator'

const host = ref<HTMLDivElement | null>(null)
let editor: monaco.editor.IStandaloneCodeEditor | null = null
let saveTimer: number | undefined
let suppressSave = false
const currentPath = ref<string | null>(null)

async function loadActiveFile(): Promise<void> {
  const path = workspaceStore.state.activeIndicatorPath
  if (!path || !editor) return
  try {
    const text = await window.api.readTextFile(path)
    currentPath.value = path
    suppressSave = true
    editor.setValue(text)
    suppressSave = false
    layoutStore.appendLog(`加载 ${path}`)
  } catch (error) {
    suppressSave = false
    layoutStore.appendLog(`读取失败: ${String(error)}`)
  }
}

function scheduleSave(): void {
  if (suppressSave || !editor || !currentPath.value) return
  if (saveTimer) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(async () => {
    if (!editor || !currentPath.value) return
    try {
      await window.api.writeTextFile(currentPath.value, editor.getValue())
      layoutStore.appendLog(`已保存 ${currentPath.value}`)
      await recalculateActivePythonIndicator('editor-save')
    } catch (error) {
      layoutStore.appendLog(`保存失败: ${String(error)}`)
    }
  }, 500)
}

onMounted(async () => {
  await nextTick()
  if (!host.value) return
  editor = monaco.editor.create(host.value, {
    value: '# 打开工作区后编辑 indicators/*.py\n',
    language: 'python',
    theme: 'vs-dark',
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: 13,
    fontFamily: "Cascadia Code, Consolas, 'Sarasa Mono SC', monospace",
    scrollBeyondLastLine: false,
    tabSize: 4
  })
  editor.onDidChangeModelContent(() => scheduleSave())
  await loadActiveFile()
})

watch(
  () => workspaceStore.state.activeIndicatorPath,
  () => {
    void loadActiveFile()
  }
)

onBeforeUnmount(() => {
  if (saveTimer) window.clearTimeout(saveTimer)
  editor?.dispose()
  editor = null
})
</script>

<template>
  <section class="panel editor-panel">
    <div class="panel-header">
      <div class="tabs">
        <button
          class="tab"
          :class="{ active: layoutStore.state.bottomTab === 'editor' }"
          type="button"
          @click="layoutStore.setBottomTab('editor')"
        >
          Python
        </button>
        <button
          class="tab"
          :class="{ active: layoutStore.state.bottomTab === 'logs' }"
          type="button"
          @click="layoutStore.setBottomTab('logs')"
        >
          日志
        </button>
      </div>
      <span class="muted file">{{ currentPath || '未选择文件' }}</span>
    </div>
    <div v-show="layoutStore.state.bottomTab === 'editor'" ref="host" class="monaco-host" />
    <pre v-show="layoutStore.state.bottomTab === 'logs'" class="logs">{{
      layoutStore.state.logs.join('\n')
    }}</pre>
  </section>
</template>

<style scoped>
.editor-panel {
  height: 100%;
  border: none;
  border-top: 1px solid var(--border-soft);
  display: flex;
  flex-direction: column;
}

.panel-header {
  justify-content: space-between;
}

.file {
  max-width: 55%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-transform: none;
  letter-spacing: 0;
  font-family: var(--font-mono);
  font-size: 11px;
}

.monaco-host,
.logs {
  flex: 1;
  min-height: 0;
}

.logs {
  margin: 0;
  padding: 10px 12px;
  overflow: auto;
  background: #1a1a1a;
  color: #c8c8c8;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.45;
  white-space: pre-wrap;
}
</style>

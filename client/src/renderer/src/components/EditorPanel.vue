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

async function loadActiveFile(opts?: { quiet?: boolean }): Promise<void> {
  const path = workspaceStore.state.activeEditorPath || workspaceStore.state.activeIndicatorPath
  if (!path || !editor) return
  try {
    const text = await window.api.readTextFile(path)
    currentPath.value = path
    suppressSave = true
    editor.setValue(text)
    suppressSave = false
    if (!opts?.quiet) layoutStore.appendLog(`加载 ${path}`)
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

function sameScriptPath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase()
  return norm(a) === norm(b) || norm(a).endsWith('/' + norm(b).split('/').pop()!)
}

async function revealLocation(file: string | null, line: number | null): Promise<void> {
  if (!editor) return
  if (file && !sameScriptPath(file, workspaceStore.state.activeEditorPath)) {
    const match =
      workspaceStore.state.indicators.find((item) => sameScriptPath(item.path, file)) ||
      workspaceStore.state.strategies.find((item) => sameScriptPath(item.path, file))
    if (match) {
      workspaceStore.openEditorFile(match.path)
      await loadActiveFile()
    } else {
      workspaceStore.openEditorFile(file)
      await loadActiveFile()
    }
  }
  layoutStore.setBottomTab('editor')
  await nextTick()
  if (line != null && line >= 1) {
    editor.revealLineInCenter(line)
    editor.setPosition({ lineNumber: line, column: 1 })
    editor.focus()
  } else {
    editor.focus()
  }
}

function onLogClick(entry: { file?: string | null; line?: number | null }): void {
  if (entry.file || entry.line) {
    void revealLocation(entry.file ?? null, entry.line ?? null)
  }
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
  () => workspaceStore.state.activeEditorPath,
  () => {
    void loadActiveFile()
  }
)

watch(
  () => workspaceStore.state.activeFileEpoch,
  () => {
    // External disk change for the active script — reload editor buffer.
    void loadActiveFile({ quiet: true })
  }
)

watch(
  () => layoutStore.state.editorReveal,
  (reveal) => {
    if (!reveal) return
    void revealLocation(reveal.file, reveal.line).finally(() => {
      layoutStore.clearEditorReveal()
    })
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
    <div v-show="layoutStore.state.bottomTab === 'logs'" class="logs">
      <button
        v-for="entry in layoutStore.state.logs"
        :key="entry.id"
        type="button"
        class="log-line"
        :class="{ clickable: entry.file || entry.line }"
        @click="onLogClick(entry)"
      >
        {{ entry.text }}
      </button>
    </div>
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
  padding: 8px 0;
  overflow: auto;
  background: #1a1a1a;
  display: flex;
  flex-direction: column;
  align-items: stretch;
}

.log-line {
  display: block;
  width: 100%;
  margin: 0;
  padding: 2px 12px;
  border: 0;
  background: transparent;
  color: #c8c8c8;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.45;
  text-align: left;
  white-space: pre-wrap;
  word-break: break-all;
}

.log-line.clickable {
  color: #9cdcfe;
  cursor: pointer;
}

.log-line.clickable:hover {
  background: rgba(255, 255, 255, 0.04);
}
</style>

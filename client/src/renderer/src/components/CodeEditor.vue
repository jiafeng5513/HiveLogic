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
    const lang = path.toLowerCase().endsWith('.py') ? 'python' : 'plaintext'
    const model = editor.getModel()
    if (model) monaco.editor.setModelLanguage(model, lang)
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
      const n = currentPath.value.replace(/\\/g, '/').toLowerCase()
      if (n.includes('/indicators/') && n.endsWith('.py')) {
        await recalculateActivePythonIndicator('editor-save')
      }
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
    workspaceStore.openEditorFile(file)
    await loadActiveFile({ quiet: true })
  }
  layoutStore.focusIdeEditor()
  await nextTick()
  if (line != null && line >= 1) {
    editor.revealLineInCenter(line)
    editor.setPosition({ lineNumber: line, column: 1 })
    editor.focus()
  } else {
    editor.focus()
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

defineExpose({
  currentPath,
  focus: () => editor?.focus()
})
</script>

<template>
  <div class="code-editor">
    <div ref="host" class="monaco-host" />
    <div v-if="currentPath" class="path muted" :title="currentPath">{{ currentPath }}</div>
  </div>
</template>

<style scoped>
.code-editor {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
}

.monaco-host {
  flex: 1;
  min-height: 0;
}

.path {
  position: absolute;
  right: 8px;
  bottom: 4px;
  max-width: 70%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 10px;
  opacity: 0.65;
  pointer-events: none;
}
</style>

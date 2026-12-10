<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as monaco from 'monaco-editor'
import { workspaceStore } from '../stores/workspace'
import { layoutStore } from '../stores/layout'
import { recalculateActivePythonIndicator } from '../python/orchestrator'
import { renderMarkdown } from '../utils/markdown'

export type MdViewMode = 'preview' | 'source'

const props = withDefaults(
  defineProps<{
    /** Explicit file path for this editor instance (dock leaf). */
    path?: string | null
    /** Markdown Preview / Source; ignored for non-.md files. */
    mdViewMode?: MdViewMode
  }>(),
  { path: null, mdViewMode: 'source' }
)

const host = ref<HTMLDivElement | null>(null)
let editor: monaco.editor.IStandaloneCodeEditor | null = null
let saveTimer: number | undefined
let suppressSave = false
const currentPath = ref<string | null>(null)
const sourceText = ref('')

const isMarkdown = computed(() => !!currentPath.value && /\.md$/i.test(currentPath.value))
const showPreview = computed(
  () => isMarkdown.value && props.mdViewMode === 'preview'
)
const previewHtml = computed(() =>
  showPreview.value ? renderMarkdown(sourceText.value) : ''
)

function languageForPath(path: string): string {
  const n = path.toLowerCase()
  if (n.endsWith('.py')) return 'python'
  if (n.endsWith('.md')) return 'markdown'
  if (n.endsWith('.json')) return 'json'
  if (n.endsWith('.ts') || n.endsWith('.tsx')) return 'typescript'
  if (n.endsWith('.js') || n.endsWith('.jsx')) return 'javascript'
  if (n.endsWith('.css')) return 'css'
  if (n.endsWith('.html') || n.endsWith('.vue')) return 'html'
  return 'plaintext'
}

function clearEditor(): void {
  if (!editor) return
  if (saveTimer) {
    window.clearTimeout(saveTimer)
    saveTimer = undefined
  }
  currentPath.value = null
  sourceText.value = ''
  suppressSave = true
  editor.setValue('')
  const model = editor.getModel()
  if (model) monaco.editor.setModelLanguage(model, 'plaintext')
  suppressSave = false
}

async function loadActiveFile(opts?: { quiet?: boolean }): Promise<void> {
  if (!editor) return
  // Prefer per-instance path (dock leaf); fall back to global active editor.
  const path = props.path ?? workspaceStore.state.activeEditorPath
  if (!path) {
    clearEditor()
    return
  }
  try {
    const text = await window.api.readTextFile(path)
    currentPath.value = path
    sourceText.value = text
    suppressSave = true
    const lang = languageForPath(path)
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
      const value = editor.getValue()
      sourceText.value = value
      await window.api.writeTextFile(currentPath.value, value)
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

function triggerFind(): void {
  if (!editor) return
  // Sync buffer if we were in preview (Monaco still holds last source).
  void editor.getAction('actions.find')?.run()
  editor.focus()
}

function focus(): void {
  editor?.focus()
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
  editor.onDidChangeModelContent(() => {
    if (!suppressSave && editor) sourceText.value = editor.getValue()
    scheduleSave()
  })
  await loadActiveFile()
})

watch(
  () => props.path ?? workspaceStore.state.activeEditorPath,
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

watch(
  () => props.mdViewMode,
  async (mode) => {
    if (mode === 'source') {
      await nextTick()
      editor?.layout()
      editor?.focus()
    }
  }
)

onBeforeUnmount(() => {
  if (saveTimer) window.clearTimeout(saveTimer)
  editor?.dispose()
  editor = null
})

defineExpose({
  currentPath,
  isMarkdown,
  focus,
  triggerFind
})
</script>

<template>
  <div class="code-editor">
    <div
      ref="host"
      class="monaco-host"
      :class="{ hidden: showPreview }"
      :aria-hidden="showPreview"
    />
    <div
      v-if="showPreview"
      class="md-preview"
      tabindex="0"
      v-html="previewHtml"
    />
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

.monaco-host.hidden {
  position: absolute;
  inset: 0;
  visibility: hidden;
  pointer-events: none;
}

.md-preview {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 16px 20px 28px;
  color: var(--text);
  line-height: 1.65;
  font-size: 13px;
}

.md-preview :deep(h1),
.md-preview :deep(h2),
.md-preview :deep(h3),
.md-preview :deep(h4),
.md-preview :deep(h5),
.md-preview :deep(h6) {
  margin: 1.1em 0 0.45em;
  color: var(--text-strong);
  line-height: 1.3;
  font-weight: 650;
}

.md-preview :deep(h1) {
  font-size: 1.55em;
  border-bottom: 1px solid var(--border-soft);
  padding-bottom: 0.25em;
}

.md-preview :deep(h2) {
  font-size: 1.3em;
  border-bottom: 1px solid var(--border-soft);
  padding-bottom: 0.2em;
}

.md-preview :deep(h3) {
  font-size: 1.12em;
}

.md-preview :deep(p),
.md-preview :deep(ul),
.md-preview :deep(ol),
.md-preview :deep(blockquote) {
  margin: 0.55em 0;
}

.md-preview :deep(ul),
.md-preview :deep(ol) {
  padding-left: 1.4em;
}

.md-preview :deep(li) {
  margin: 0.2em 0;
}

.md-preview :deep(blockquote) {
  padding: 0.2em 0 0.2em 0.9em;
  border-left: 3px solid var(--accent);
  color: var(--text-muted);
}

.md-preview :deep(hr) {
  border: none;
  border-top: 1px solid var(--border);
  margin: 1.2em 0;
}

.md-preview :deep(a) {
  color: var(--accent);
  text-decoration: none;
}

.md-preview :deep(a:hover) {
  text-decoration: underline;
}

.md-preview :deep(code) {
  font-family: var(--font-mono);
  font-size: 0.92em;
  padding: 0.1em 0.35em;
  border-radius: 4px;
  background: var(--bg-elevated);
}

.md-preview :deep(pre) {
  margin: 0.75em 0;
  padding: 12px 14px;
  overflow: auto;
  border-radius: 8px;
  background: #1a1a1a;
  border: 1px solid var(--border-soft);
}

.md-preview :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: 12px;
  line-height: 1.5;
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
  z-index: 1;
}
</style>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as monaco from 'monaco-editor'
import { attachNavigation } from '../python/navigation'
import { toWorkspaceRelative } from '../utils/workspacePaths'
import { workspaceStore } from '../stores/workspace'
import { layoutStore } from '../stores/layout'
import { changingLayout } from './dock/placement'
import { pendingLocation } from '../stores/editorNavigation'
import { canCloseDocuments, modified, registerDocument } from '../stores/editorDocuments'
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
let binding: ReturnType<typeof registerDocument> | undefined
let model: monaco.editor.ITextModel | null = null
let disposeNavigation: (() => void) | undefined
const readOnly = computed(() => !!currentPath.value && toWorkspaceRelative(workspaceStore.workspacePath.value, currentPath.value) === null)
let readGeneration = 0
function canClose() {
  return !currentPath.value || canCloseDocuments(currentPath.value)
}
const conflict = ref('')
watch(() => modified(props.path ?? ''), dirty => { if (!dirty) conflict.value = '' })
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
  if (n.endsWith('.py') || n.endsWith('.pyi')) return 'python'
  if (n.endsWith('.md')) return 'markdown'
  if (n.endsWith('.json')) return 'json'
  if (n.endsWith('.ts') || n.endsWith('.tsx')) return 'typescript'
  if (n.endsWith('.js') || n.endsWith('.jsx')) return 'javascript'
  if (n.endsWith('.css')) return 'css'
  if (n.endsWith('.html') || n.endsWith('.vue')) return 'html'
  return 'plaintext'
}

function detach() {
  binding?.dispose()
  binding = undefined
  editor?.setModel(null)
  model?.dispose()
  model = null
  currentPath.value = null
  sourceText.value = ''
}

async function loadActiveFile(opts?: { quiet?: boolean }): Promise<void> {
  if (!editor) return
  const path = props.path ?? workspaceStore.state.activeEditorPath
  const token = ++readGeneration
  if (path !== currentPath.value) detach()
  if (!path) return
  try {
    const version = model?.getVersionId()
    const text = await window.api.readTextFile(path)
    if (!editor || token !== readGeneration) return
    conflict.value = binding?.conflicts(text) ? '磁盘文件已修改，草稿已保留。保存时可选择使用本地或外部更改。' : ''
    if (modified(path) || model?.getVersionId() !== version) return
    if (binding) {
      binding.refresh(text)
      return
    }
    const uri = monaco.Uri.file(path)
    model = monaco.editor.createModel(text, languageForPath(path),
      monaco.editor.getModel(uri) ? uri.with({ query: crypto.randomUUID() }) : uri)
    binding = registerDocument(path, model, text)
    currentPath.value = path
    sourceText.value = model.getValue()
    editor.updateOptions({ readOnly: readOnly.value })
    editor.setModel(model)
    if (!opts?.quiet) layoutStore.appendLog('加载 ' + path)
  } catch (error) {
    if (token !== readGeneration) return
    conflict.value = '无法读取磁盘文件，请检查是否已移动或删除。'
    layoutStore.appendLog('读取失败: ' + String(error))
  }
}

let viewState: monaco.editor.ICodeEditorViewState | null = null
function remember() {
  if (editor) viewState = editor.saveViewState()
}
function applyLocation() {
  const dest = pendingLocation.value
  if (!dest || !editor || !model || dest.path !== currentPath.value || !host.value?.isConnected) return
  pendingLocation.value = undefined
  viewState = null
  if (dest.view) editor.restoreViewState(dest.view)
  else if (dest.line) {
    const column = dest.column ?? 1
    editor.setSelection({ startLineNumber: dest.line, startColumn: column,
      endLineNumber: dest.line, endColumn: column + (dest.length ?? 0) })
    editor.revealLineInCenter(dest.line)
  }
  editor.focus()
}
watch(pendingLocation, () => nextTick(applyLocation), { flush: 'post' })

function layout() {
  editor?.layout()
  if (editor && host.value?.isConnected && viewState) {
    editor.restoreViewState(viewState)
    viewState = null
  }
  applyLocation()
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
    model: null,
    theme: 'vs-dark',
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: 13,
    fontFamily: "Cascadia Code, Consolas, 'Sarasa Mono SC', monospace",
    scrollBeyondLastLine: false,
    tabSize: 4
  })
  disposeNavigation = attachNavigation(editor)
  editor.onDidChangeModelContent(() => {
    if (model && isMarkdown.value) sourceText.value = model.getValue()
  })
  editor.onDidFocusEditorText(() => {
    if (currentPath.value) workspaceStore.syncActiveEditor(currentPath.value)
  })
  editor.onDidBlurEditorWidget(() => { if (!changingLayout.value) binding?.blur() })
  await loadActiveFile()
  applyLocation()
})

watch(
  () => props.path ?? workspaceStore.state.activeEditorPath,
  (path) => {
    if (props.path && path && binding && model && currentPath.value !== path) {
      readGeneration++
      binding.move(path)
      currentPath.value = path
      monaco.editor.setModelLanguage(model, languageForPath(path))
      return
    }
    void loadActiveFile()
  }
)

watch(
  () => workspaceStore.state.activeFileEpoch,
  () => {
    const path = props.path
    if (path && workspaceStore.state.changedFiles.some(p => path === p || path.startsWith(p + '/') || path.startsWith(p + '\\')))
      void loadActiveFile({ quiet: true })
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
  ++readGeneration
  detach()
  disposeNavigation?.()
  editor?.dispose()
  editor = null
})

defineExpose({
  canClose,
  layout,
  snapshot: () => editor?.saveViewState() ?? viewState,
  remember,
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
    <div v-if="conflict" role="alert">{{ conflict }}</div>
    <div v-if="currentPath" class="path muted" :title="currentPath">{{ readOnly ? '只读 · ' : '' }}{{ currentPath }}</div>
  </div>
</template>

<style scoped>
.monaco-host :deep(.python-definition-link) {
  cursor: pointer;
  text-decoration: underline;
  color: var(--accent) !important;
}
.monaco-host :deep(.view-zones:has(.python-peek)) {
  z-index: 6;
  pointer-events: none;
}
.monaco-host :deep(.python-peek) {
  pointer-events: auto; z-index: 5;
  background:var(--bg-panel); border-block:1px solid var(--accent); color:var(--text-strong);
  overflow:auto; box-sizing:border-box; padding:4px 8px; font-size:12px;
}
.monaco-host :deep(.python-peek button) {
  color:var(--accent); background:none; border:0; cursor:pointer; font:inherit;
}
.monaco-host :deep(.python-peek pre) { margin:5px 0; line-height:1.5; white-space:pre }

[role=alert] { padding: 5px 8px; background: var(--bg-panel); color: var(--text); font-size: 12px }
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

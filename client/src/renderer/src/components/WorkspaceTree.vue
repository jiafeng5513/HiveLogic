<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import ScriptWizard from './ScriptWizard.vue'
import { toWorkspaceRelative } from '../utils/workspacePaths'
import type { FileAction, WorkspaceTreeNode } from '../../../shared/ipc'
import { workspaceStore } from '../stores/workspace'
import WorkspaceTreeNodeRow from './WorkspaceTreeNode.vue'

const props = defineProps<{
  nodes: readonly WorkspaceTreeNode[]
  activePath?: string | null
  /** Case-insensitive name filter; ancestors of matches stay visible. */
  filterQuery?: string
}>()

const emit = defineEmits<{
  openFile: [path: string]
}>()

const expanded = reactive<Record<string, boolean>>({})
const rootName = computed(() => workspaceStore.state.current?.name || 'workspace')
const filter = computed(() => (props.filterQuery || '').trim().toLowerCase())

function walkDirs(
  nodes: readonly WorkspaceTreeNode[],
  visit: (n: WorkspaceTreeNode) => void
): void {
  for (const n of nodes) {
    if (n.kind === 'dir') {
      visit(n)
      if (n.children?.length) walkDirs(n.children, visit)
    }
  }
}

function nodeMatches(node: WorkspaceTreeNode, q: string): boolean {
  if (node.name.toLowerCase().includes(q)) return true
  if (node.kind === 'dir' && node.children?.length) {
    return node.children.some((c) => nodeMatches(c, q))
  }
  return false
}

const visibleNodes = computed(() => {
  const q = filter.value
  if (!q) return props.nodes
  return props.nodes.filter((n) => nodeMatches(n, q))
})

watch(
  () => props.nodes,
  (nodes) => {
    for (const n of nodes) {
      if (n.kind === 'dir' && expanded[n.path] === undefined) {
        expanded[n.path] =
          n.name === 'indicators' || n.name === 'strategies' || n.name === '.hivelogic'
      }
    }
  },
  { immediate: true, deep: true }
)

watch(filter, (q) => {
  if (!q) return
  walkDirs(props.nodes, (n) => {
    if (nodeMatches(n, q)) expanded[n.path] = true
  })
})

function toggle(node: WorkspaceTreeNode): void {
  if (node.kind !== 'dir') return
  expanded[node.path] = !expanded[node.path]
}

function expandAll(): void {
  walkDirs(props.nodes, (n) => {
    expanded[n.path] = true
  })
}

function collapseAll(): void {
  walkDirs(props.nodes, (n) => {
    expanded[n.path] = false
  })
}

const selected = ref('')
const root = workspaceStore.workspacePath
const menu = ref<HTMLDialogElement>()
const form = ref<HTMLDialogElement>()
const wizard = ref<'indicators' | 'strategies'>()
const operation = ref<'file' | 'folder' | 'rename' | 'move'>('file')
const captions = { file: '新建文件', folder: '新建文件夹', rename: '重命名', move: '移至目录' }
const entry = ref('')
const busy = ref(false)
const parent = (p: string) => p.substring(0, p.lastIndexOf('/'))
const leaf = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const nodes = computed(() => {
  const index = new Map<string, WorkspaceTreeNode>()
  function visit(items: readonly WorkspaceTreeNode[]) {
    for (const n of items) {
      const path = toWorkspaceRelative(root.value, n.path)
      if (path && /^(library|research|indicators|strategies)(\/|$)/.test(path)) index.set(path, n)
      if (n.children) visit(n.children)
    }
  }
  visit(props.nodes)
  return index
})
const current = computed(() => nodes.value.get(selected.value))
const directory = computed(() => current.value?.kind === 'dir' ? selected.value : parent(selected.value))
const category = computed(() => directory.value.split('/')[0])
const folders = computed(() => [...nodes.value].filter(([p, n]) => n.kind === 'dir' &&
  p.split('/')[0] === category.value && p !== selected.value && !p.startsWith(selected.value + '/')).map(([p]) => p))
const clipboard = ref<{ op: 'copy' | 'move'; path: string }>()
let dragging = ''
watch(root, () => {
  clipboard.value = undefined
  selected.value = dragging = ''
  form.value?.close()
  menu.value?.close()
})

function row(e: Event) {
  const path = (e.target as HTMLElement).closest<HTMLElement>('[data-path]')?.dataset.path
  return path ? toWorkspaceRelative(root.value, path) || '' : ''
}
function selectRow(e: Event) { selected.value = row(e) }
function context(e: MouseEvent) {
  selectRow(e)
  if (!current.value || !menu.value) return
  const el = menu.value
  el.showModal()
  el.style.left = Math.max(0, Math.min(e.clientX, innerWidth - el.offsetWidth)) + 'px'
  el.style.top = Math.max(0, Math.min(e.clientY, innerHeight - el.offsetHeight)) + 'px'
}
function ask(op: typeof operation.value) {
  menu.value?.close()
  if (!current.value) { window.alert('请先选择脚本根目录或其中的文件'); return }
  operation.value = op
  entry.value = op === 'move' ? parent(selected.value) : op === 'rename' ? leaf(selected.value) : ''
  form.value?.showModal()
  void nextTick(() => form.value?.querySelector('input')?.select())
}
function remember(op: 'copy' | 'move') {
  clipboard.value = { op, path: selected.value }
  menu.value?.close()
}
async function run(action: FileAction) {
  menu.value?.close()
  if (busy.value) return false
  busy.value = true
  try {
    await workspaceStore.fileAction(action)
    form.value?.close()
    const dest = 'target' in action ? action.target : action.path
    for (let p = parent(dest); p; p = parent(p)) {
      const node = nodes.value.get(p)
      if (node) expanded[node.path] = true
    }
    selected.value = dest
    return true
  } catch (error) {
    window.alert(String(error))
    return false
  } finally { busy.value = false }
}
function submit() {
  const op = operation.value
  const name = entry.value.trim()
  if (!name || (op !== 'move' && /[\\/]/.test(name))) return window.alert('请输入单个有效名称')
  if (op === 'move' || op === 'rename') {
    const path = selected.value
    void run({ op: 'move', path, target: op === 'move' ? name + '/' + leaf(path) : parent(path) + '/' + name })
  } else void run({ op, path: directory.value + '/' + name })
}
async function paste() {
  const item = clipboard.value
  if (!item) return
  if (await run({ ...item, target: directory.value + '/' + leaf(item.path) }) && item.op === 'move')
    clipboard.value = undefined
}
function trash() {
  menu.value?.close()
  if (window.confirm('将 ' + selected.value + ' 及其内容移至系统废纸篓？'))
    void run({ op: 'trash', path: selected.value })
}
function drag(e: DragEvent) {
  const path = row(e)
  if (!nodes.value.has(path) || !parent(path)) return e.preventDefault()
  dragging = path
  e.dataTransfer?.setData('application/x-hivelogic-file', path)
}
function acceptFileDrag(e: DragEvent) {
  if (!dragging) return false
  e.preventDefault()
  e.stopPropagation()
  return true
}
function drop(e: DragEvent) {
  if (!acceptFileDrag(e)) return
  const path = dragging
  dragging = ''
  const dest = row(e)
  if (!path || nodes.value.get(dest)?.kind !== 'dir' || parent(path) === dest) return
  void run({ op: 'move', path, target: dest + '/' + leaf(path) })
}

function copyPath() {
  if (current.value) void navigator.clipboard.writeText(current.value.path)
  menu.value?.close()
}
defineExpose({ expandAll, collapseAll })
</script>

<template>
  <div class="ws-tree">
    <div class="root-row">
      <span class="chev open" aria-hidden="true" />
      <span class="icon folder" aria-hidden="true" />
      <span class="label root">{{ rootName }}</span>
      <button title="新建文件" @click="ask('file')">＋</button>
      <button title="新建文件夹" @click="ask('folder')">⊞</button>
      <button title="全部折叠" @click="collapseAll">⊟</button>
    </div>
    <Teleport to="body">
      <dialog ref="menu" class="file-menu" @click.self="menu?.close()">
        <button v-if="category === 'indicators' || category === 'strategies'"
          @click="menu?.close(); wizard = category === 'indicators' ? 'indicators' : 'strategies'">
          新建{{ category === 'indicators' ? '指标' : '策略' }}…
        </button>
        <button @click="ask('file')">新建文件…</button>
        <button @click="ask('folder')">新建文件夹…</button>
        <template v-if="parent(selected)">
          <button @click="ask('rename')">重命名…</button>
          <button @click="remember('copy')">复制</button>
          <button @click="remember('move')">剪切</button>
          <button @click="ask('move')">移至目录…</button>
        </template>
        <button :disabled="!clipboard" @click="paste">粘贴</button>
        <button @click="copyPath">复制路径</button>
        <button @click="run({op:'show', path:selected})">在文件管理器中显示</button>
        <button v-if="parent(selected)" @click="trash">移至废纸篓…</button>
      </dialog>
      <dialog ref="form">
        <form @submit.prevent="submit">
          <strong>{{ captions[operation] }}</strong>
          <small>{{ operation === 'file' || operation === 'folder' ? directory : selected }}</small>
          <select v-if="operation === 'move'" v-model="entry">
            <option v-for="path in folders" :key="path">{{ path }}</option>
          </select>
          <input v-else v-model="entry" autofocus required placeholder="名称" />
          <footer><button type="button" @click="form?.close()">取消</button>
            <button :disabled="busy || !entry.trim()" type="submit">确定</button></footer>
        </form>
      </dialog>
    </Teleport>
    <ScriptWizard v-if="wizard" :folder="wizard" :subdir="directory.split('/').slice(1).join('/')"
      @close="wizard = undefined" />
    <ul class="tree-list" role="tree" @click.capture="selectRow" @contextmenu.prevent.stop="context"
      @dragstart.stop="drag" @dragend="dragging = ''" @dragover="acceptFileDrag" @drop="drop">
      <WorkspaceTreeNodeRow
        v-for="node in visibleNodes"
        :key="node.path"
        :node="node"
        :depth="0"
        :expanded="expanded"
        :active-path="activePath"
        :filter-query="filter"
        @toggle="toggle"
        @open-file="emit('openFile', $event)"
      />
    </ul>
    <div v-if="filter && !visibleNodes.length" class="empty muted">无匹配文件</div>
  </div>
</template>

<style scoped>
dialog { margin: auto; padding: 12px; background: var(--bg-panel); color: var(--text); border: 1px solid var(--border-soft); border-radius: 6px; box-shadow: 0 8px 26px #0006; font-size: 12px }
.file-menu { margin: 0; position: fixed; padding: 4px; min-width: 166px; max-height: 95vh }
.file-menu::backdrop { background: transparent }
button, input, select { font: inherit; color: inherit; border: none; padding: 5px 9px; border-radius: 3px; background: var(--bg-active) }
button { cursor: pointer }
button:disabled { opacity: .45 }
button:hover:not(:disabled) { background: var(--accent-soft) }
.file-menu button { display: block; width: 100%; text-align: left; background: transparent }
form { display: grid; gap: 10px; min-width: 260px; max-width: 60vw }
small { overflow-wrap: anywhere; color: var(--text-muted) }
footer { display: flex; justify-content: end; gap: 6px }
button[type=submit] { background: var(--accent); color: white }
.root-row button { padding: 2px 4px; background: transparent; font-size: 13px }
.root-row .root { flex: 1 }

.ws-tree {
  height: 100%;
  overflow: auto;
  padding: 4px 0 8px;
  font-size: 12px;
  user-select: none;
}

.root-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px 6px;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  font-size: 11px;
}

.tree-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.root-row .chev.open::before,
:deep(.chev.open)::before {
  content: '▼';
}

:deep(.chev.closed)::before {
  content: '▶';
}

:deep(.chev.leaf)::before {
  content: '';
}

.root-row .chev,
:deep(.chev) {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 9px;
}

.root-row .icon,
:deep(.icon) {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  font-size: 11px;
  line-height: 1;
}

.root-row .icon.folder::before,
:deep(.icon.folder)::before,
:deep(.icon.folder-open)::before {
  content: '📁';
}

:deep(.icon.file)::before,
:deep(.icon.ext-md)::before,
:deep(.icon.ext-json)::before,
:deep(.icon.ext-txt)::before {
  content: '📄';
}

:deep(.icon.ext-py)::before {
  content: '🐍';
}

.root-row .label,
:deep(.label) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.root-row .label.root {
  font-weight: 600;
}

.empty {
  padding: 10px 12px;
  font-size: 12px;
}

:deep(.tree-row) {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 22px;
  padding-right: 8px;
  cursor: pointer;
  color: var(--text);
}

:deep(.tree-row:hover) {
  background: var(--bg-hover);
}

:deep(.tree-row.active) {
  background: var(--accent-soft);
  color: var(--text-strong);
}
</style>

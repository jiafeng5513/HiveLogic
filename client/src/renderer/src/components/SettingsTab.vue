<script setup lang="ts">
import { checkLevel } from '../stores/language'
import { checkLevels } from '../../../shared/language'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { modes, saveSettings, setDelay } from '../stores/editorDocuments'
import { dockLayout, locations, setPreference, type ViewKind } from '../stores/dockLayout'
import { workspaceStore } from '../stores/workspace'
import type {
  PythonEnvInfo,
  PythonExistingCandidate,
  PythonInterpreterEntry,
  PythonInterpreterKind,
  PythonSdkProgressPayload
} from '../../../shared/ipc'

type SectionId = 'editor' | 'workspace' | 'python' | 'appearance' | 'shortcuts'
type AddMode = 'new' | 'existing'
type NewKind = 'venv' | 'conda' | 'uv'
type ExistingKind = 'python' | 'venv' | 'conda' | 'uv'

const SECTIONS: { id: SectionId; title: string; hint: string }[] = [
  { id: 'workspace', title: '工作区', hint: '目录与视图打开位置' },
  { id: 'python', title: 'Python 环境', hint: '解释器与 hivelogic' },
  { id: 'editor', title: '编辑器', hint: '文件保存' },
  { id: 'appearance', title: '外观', hint: '即将提供' },
  { id: 'shortcuts', title: '快捷键', hint: '代码导航' }
]

const viewLabels: Record<ViewKind, string> = { study: '回测报告', editor: '文件编辑器', logs: '日志' }
const zoneLabels = { main: '主标签页', bottom: '底部面板', right: '右栏' }

const KIND_LABEL: Record<PythonInterpreterKind, string> = {
  python: 'Python',
  venv: 'Virtualenv',
  conda: 'Conda',
  uv: 'uv'
}

const activeSection = ref<SectionId>('workspace')
const env = ref<PythonEnvInfo | null>(null)
const busy = ref(false)
const message = ref('')
const selectedId = ref<string | null>(null)

const showAdd = ref(false)
const addMode = ref<AddMode>('new')
const newKind = ref<NewKind>('venv')
const existingKind = ref<ExistingKind>('python')
const basePython = ref('')
const location = ref('')
const existingPath = ref('')
const pythonVersion = ref('3.12')
const condaPath = ref('')
const condaName = ref('hivelogic')
const uvPath = ref('')
const inheritSitePackages = ref(false)
const locationOccupied = ref(false)
const overrideExisting = ref(false)
const addError = ref('')
const versionOptions = ref<string[]>([])
const versionsLoading = ref(false)
const versionsError = ref('')
const existingCandidates = ref<PythonExistingCandidate[]>([])
const existingLoading = ref(false)
const existingError = ref('')
const progressOp = ref<'install' | 'uninstall' | null>(null)
const progressRunning = ref(false)
const progressLines = ref<string[]>([])
const progressLogEl = ref<HTMLPreElement | null>(null)
const settingsRoot = ref<HTMLElement | null>(null)
/** 按设置页自身宽度切换紧凑布局（侧栏展开时 viewport media 不准） */
const compactLayout = ref(false)
let settingsResizeObserver: ResizeObserver | null = null
let unsubSdkProgress: (() => void) | null = null

const activeMeta = computed(() => SECTIONS.find((s) => s.id === activeSection.value)!)
const progressHeadline = computed(() => {
  if (!progressOp.value) return ''
  const last = progressLines.value[progressLines.value.length - 1]
  if (progressRunning.value) {
    return last || (progressOp.value === 'install' ? '正在安装/升级 hivelogic…' : '正在卸载 hivelogic…')
  }
  return last || (progressOp.value === 'install' ? '安装结束' : '卸载结束')
})
const interpreters = computed(() => env.value?.interpreters || [])
const selected = computed<PythonInterpreterEntry | null>(() => {
  const list = interpreters.value
  if (!list.length) return null
  if (selectedId.value) {
    const hit = list.find((i) => i.id === selectedId.value)
    if (hit) return hit
  }
  const byPath = list.find((i) => i.path === env.value?.selectedPython)
  return byPath || list[0]
})

type GateStatusKind = 'ok' | 'missing-sdk' | 'not-installable'

function gateStatusKind(entry: PythonInterpreterEntry): GateStatusKind {
  if (entry.gateOk) return 'ok'
  if (!entry.isolated) return 'not-installable'
  return 'missing-sdk'
}

function gateStatusLabel(entry: PythonInterpreterEntry): string {
  const kind = gateStatusKind(entry)
  if (kind === 'ok') return '合格'
  if (kind === 'not-installable') return '不可安装'
  return '缺 SDK'
}

function shortVersion(version: string | null): string {
  if (!version) return '?'
  const m = version.match(/^(\d+\.\d+)/)
  return m ? m[1] : version
}

function humanizeDoctorErrors(errors: string[]): string {
  const blob = errors.join(' | ')
  if (/No module named ['"]?hivelogic/.test(blob) || /hivelogic\.doctor/.test(blob)) {
    return '未安装 hivelogic'
  }
  if (/sdk_version|min.?sdk|version/i.test(blob) && /require|below|too old|不符/i.test(blob)) {
    return 'hivelogic 版本过低，请升级'
  }
  if (/numpy/i.test(blob)) return '缺少依赖（numpy）'
  if (/isolated|venv|not a virtual/i.test(blob)) return '不是可安装的隔离环境'
  if (errors.length === 1 && errors[0] && errors[0].length < 80 && !errors[0].includes('\n')) {
    return errors[0]
  }
  return '环境检查未通过'
}

const selectedStatusKind = computed(() => (selected.value ? gateStatusKind(selected.value) : null))
const selectedStatusSummary = computed(() => {
  if (!selected.value) return ''
  if (selected.value.gateOk) return '门禁通过，可用于运行 Python 指标'
  if (!selected.value.isolated) {
    return '非隔离解释器，不能直接安装 hivelogic；请改用 venv / conda / uv，或仅作新建环境的 Base'
  }
  return humanizeDoctorErrors(selected.value.errors || [])
})
const selectedRawErrors = computed(() => (selected.value?.errors || []).join('\n').trim())

const canConfirmAdd = computed(() => {
  if (addError.value && !overrideExisting.value) return false
  if (addMode.value === 'new') {
    if (newKind.value === 'venv') {
      if (!basePython.value.trim() || !location.value.trim()) return false
      if (locationOccupied.value && !overrideExisting.value) return false
      return true
    }
    if (newKind.value === 'conda') {
      return (
        !!pythonVersion.value.trim() &&
        !!condaName.value.trim() &&
        !!condaPath.value.trim() &&
        !versionsLoading.value &&
        versionOptions.value.includes(pythonVersion.value.trim())
      )
    }
    // uv
    if (
      !pythonVersion.value.trim() ||
      !uvPath.value.trim() ||
      !location.value.trim() ||
      versionsLoading.value ||
      !versionOptions.value.includes(pythonVersion.value.trim())
    ) {
      return false
    }
    if (locationOccupied.value && !overrideExisting.value) return false
    return true
  }
  if (existingLoading.value) return false
  return !!existingPath.value.trim()
})

function selectSection(id: SectionId): void {
  activeSection.value = id
  if (id === 'python') void refresh()
}

function sectionFromHash(): SectionId | null {
  const raw = (window.location.hash || '').replace(/^#/, '')
  if (raw === 'python-env' || raw === 'python') return 'python'
  if (raw === 'editor' || raw === 'workspace' || raw === 'appearance' || raw === 'shortcuts') return raw
  return null
}

function onSettingsJump(ev: Event): void {
  const detail = (ev as CustomEvent<string>).detail
  if (detail === 'python' || detail === 'python-env') selectSection('python')
}

function syncSelection(next: PythonEnvInfo): void {
  env.value = next
  const list = next.interpreters || []
  const preferred =
    list.find((i) => i.path === next.selectedPython) ||
    list.find((i) => i.id === selectedId.value) ||
    list[0]
  selectedId.value = preferred?.id ?? null
}

async function refresh(): Promise<void> {
  busy.value = true
  message.value = ''
  try {
    syncSelection(await window.api.pythonProbeEnv())
  } catch (error) {
    message.value = String(error)
  } finally {
    busy.value = false
  }
}

async function activateEntry(entry: PythonInterpreterEntry): Promise<void> {
  selectedId.value = entry.id
  busy.value = true
  message.value = ''
  try {
    syncSelection(await window.api.pythonSelectInterpreter(entry.path))
    message.value = env.value?.gateOpen
      ? '已设为当前解释器'
      : '已设为当前解释器（门禁未通过，见右侧详情）'
  } catch (error) {
    message.value = String(error)
  } finally {
    busy.value = false
  }
}

async function removeSelected(): Promise<void> {
  const entry = selected.value
  if (!entry) return
  busy.value = true
  message.value = ''
  try {
    syncSelection(await window.api.pythonRemoveInterpreter(entry.id))
    message.value = '已从列表移除（未删除磁盘上的环境）'
  } catch (error) {
    message.value = String(error)
  } finally {
    busy.value = false
  }
}

function resetNewFormDefaults(): void {
  basePython.value = env.value?.discoveredBases?.[0] || ''
  location.value = env.value?.defaultLocation || ''
  pythonVersion.value = ''
  condaPath.value = env.value?.discoveredConda || ''
  condaName.value = env.value?.defaultCondaName || 'hivelogic'
  uvPath.value = env.value?.discoveredUv || ''
  inheritSitePackages.value = false
  locationOccupied.value = false
  overrideExisting.value = false
  existingPath.value = ''
  addError.value = ''
  versionOptions.value = []
  versionsError.value = ''
}

async function refreshPythonVersions(): Promise<void> {
  if (addMode.value !== 'new' || (newKind.value !== 'conda' && newKind.value !== 'uv')) {
    versionOptions.value = []
    versionsError.value = ''
    versionsLoading.value = false
    return
  }
  const toolPath =
    newKind.value === 'conda' ? condaPath.value.trim() : uvPath.value.trim()
  versionsLoading.value = true
  versionsError.value = ''
  try {
    const res = await window.api.pythonListVersions({
      kind: newKind.value,
      toolPath: toolPath || undefined
    })
    versionOptions.value = res.versions
    versionsError.value = res.error || (res.versions.length ? '' : '未探测到可用 Python 版本')
    if (!pythonVersion.value || !res.versions.includes(pythonVersion.value)) {
      pythonVersion.value = res.versions[0] || ''
    }
  } catch (error) {
    versionOptions.value = []
    versionsError.value = String(error)
    pythonVersion.value = ''
  } finally {
    versionsLoading.value = false
  }
}

function openAddDialog(): void {
  addMode.value = 'new'
  newKind.value = 'venv'
  existingKind.value = 'venv'
  resetNewFormDefaults()
  showAdd.value = true
  void validateAddForm()
}

function closeAddDialog(): void {
  showAdd.value = false
  addError.value = ''
  locationOccupied.value = false
  overrideExisting.value = false
}

function switchToSelectExisting(pathHint?: string): void {
  addMode.value = 'existing'
  existingKind.value = newKind.value === 'venv' ? 'venv' : newKind.value
  existingPath.value = pathHint || location.value.trim()
  locationOccupied.value = false
  overrideExisting.value = false
  addError.value = ''
  void refreshExistingCandidates()
  void validateAddForm()
}

async function refreshExistingCandidates(): Promise<void> {
  if (addMode.value !== 'existing') {
    existingCandidates.value = []
    existingError.value = ''
    existingLoading.value = false
    return
  }
  existingLoading.value = true
  existingError.value = ''
  try {
    const toolPath =
      existingKind.value === 'conda'
        ? condaPath.value.trim()
        : existingKind.value === 'uv'
          ? uvPath.value.trim()
          : undefined
    const res = await window.api.pythonDiscoverExisting({
      kind: existingKind.value,
      toolPath: toolPath || undefined
    })
    existingCandidates.value = res.candidates
    existingError.value = res.error || ''
    if (existingKind.value === 'conda' && res.toolPath && !condaPath.value.trim()) {
      condaPath.value = res.toolPath
    }
    if (existingKind.value === 'uv' && res.toolPath && !uvPath.value.trim()) {
      uvPath.value = res.toolPath
    }
    if (
      !existingPath.value ||
      !res.candidates.some((c) => c.path === existingPath.value)
    ) {
      existingPath.value = res.candidates[0]?.path || existingPath.value
    }
  } catch (error) {
    existingCandidates.value = []
    existingError.value = String(error)
  } finally {
    existingLoading.value = false
  }
}

async function refreshLocationProbe(): Promise<void> {
  locationOccupied.value = false
  if (addMode.value !== 'new') return
  if (newKind.value === 'conda') return
  const loc = location.value.trim()
  if (!loc) return
  try {
    const probe = await window.api.pythonProbeLocation(loc)
    locationOccupied.value = probe.hasPython
  } catch {
    locationOccupied.value = false
  }
}

async function validateAddForm(): Promise<void> {
  addError.value = ''
  if (addMode.value === 'new') {
    if (newKind.value === 'venv') {
      if (!basePython.value.trim()) {
        addError.value = '请选择 Base Python'
        return
      }
      if (!location.value.trim()) {
        addError.value = '请指定环境 Location'
        return
      }
      await refreshLocationProbe()
      if (locationOccupied.value && !overrideExisting.value) {
        addError.value = '目标 Location 已有 Python 环境'
      }
      return
    }
    if (newKind.value === 'conda') {
      if (versionsLoading.value) {
        addError.value = '正在探测可用 Python 版本…'
        return
      }
      if (!pythonVersion.value.trim() || !versionOptions.value.includes(pythonVersion.value.trim())) {
        addError.value = versionsError.value || '请选择 Python version'
        return
      }
      if (!condaName.value.trim()) {
        addError.value = '请填写环境 Name'
        return
      }
      if (!condaPath.value.trim()) {
        addError.value = '请指定 Path to conda'
      }
      return
    }
    // uv
    if (versionsLoading.value) {
      addError.value = '正在探测可用 Python 版本…'
      return
    }
    if (!pythonVersion.value.trim() || !versionOptions.value.includes(pythonVersion.value.trim())) {
      addError.value = versionsError.value || '请选择 Python version'
      return
    }
    if (!uvPath.value.trim()) {
      addError.value = '请指定 Path to uv'
      return
    }
    if (!location.value.trim()) {
      addError.value = '请指定环境 Location'
      return
    }
    await refreshLocationProbe()
    if (locationOccupied.value && !overrideExisting.value) {
      addError.value = `Environment at '${location.value.trim()}' already exists`
    }
    return
  }
  if (existingLoading.value) {
    addError.value = '正在探测已有环境…'
    return
  }
  if (!existingPath.value.trim()) {
    addError.value = existingError.value || '请选择已有解释器或环境'
  }
}

watch(
  [
    addMode,
    newKind,
    existingKind,
    basePython,
    location,
    existingPath,
    pythonVersion,
    condaPath,
    condaName,
    uvPath,
    overrideExisting
  ],
  () => {
    void validateAddForm()
  }
)

watch(newKind, () => {
  if (addMode.value !== 'new') return
  locationOccupied.value = false
  overrideExisting.value = false
  if (newKind.value === 'conda') {
    condaPath.value = condaPath.value || env.value?.discoveredConda || ''
    condaName.value = condaName.value || env.value?.defaultCondaName || 'hivelogic'
    void refreshPythonVersions()
  } else if (newKind.value === 'uv') {
    uvPath.value = uvPath.value || env.value?.discoveredUv || ''
    location.value = location.value || env.value?.defaultLocation || ''
    void refreshPythonVersions()
  } else {
    basePython.value = basePython.value || env.value?.discoveredBases?.[0] || ''
    location.value = location.value || env.value?.defaultLocation || ''
    versionOptions.value = []
    versionsError.value = ''
  }
})

let versionsReloadTimer: ReturnType<typeof setTimeout> | null = null
watch([condaPath, uvPath], () => {
  if (addMode.value === 'new' && (newKind.value === 'conda' || newKind.value === 'uv')) {
    if (versionsReloadTimer) clearTimeout(versionsReloadTimer)
    versionsReloadTimer = setTimeout(() => {
      void refreshPythonVersions()
    }, 400)
    return
  }
  if (addMode.value === 'existing' && (existingKind.value === 'conda' || existingKind.value === 'uv')) {
    if (versionsReloadTimer) clearTimeout(versionsReloadTimer)
    versionsReloadTimer = setTimeout(() => {
      void refreshExistingCandidates()
    }, 400)
  }
})

watch([addMode, existingKind], () => {
  if (addMode.value !== 'existing') return
  if (existingKind.value === 'conda') {
    condaPath.value = condaPath.value || env.value?.discoveredConda || ''
  }
  if (existingKind.value === 'uv') {
    uvPath.value = uvPath.value || env.value?.discoveredUv || ''
  }
  void refreshExistingCandidates()
})

async function browseBase(): Promise<void> {
  const path = await window.api.pythonBrowseExecutable()
  if (path) basePython.value = path
}

async function browseLocation(): Promise<void> {
  const path = await window.api.pythonBrowseDirectory('选择新建环境目录')
  if (path) location.value = path
}

async function browseConda(): Promise<void> {
  const path = await window.api.pythonBrowseExecutable()
  if (path) condaPath.value = path
}

async function browseUv(): Promise<void> {
  const path = await window.api.pythonBrowseExecutable()
  if (path) uvPath.value = path
}

async function browseExisting(): Promise<void> {
  const path = await window.api.pythonBrowseExecutable()
  if (!path) return
  existingPath.value = path
  if (!existingCandidates.value.some((c) => c.path === path)) {
    existingCandidates.value = [
      {
        path,
        label: path,
        version: null,
        kind: existingKind.value
      },
      ...existingCandidates.value
    ]
  }
}

async function confirmAdd(): Promise<void> {
  await validateAddForm()
  if (!canConfirmAdd.value) return
  busy.value = true
  message.value = ''
  try {
    if (addMode.value === 'new') {
      if (newKind.value === 'venv') {
        syncSelection(
          await window.api.pythonCreateEnv({
            kind: 'venv',
            basePython: basePython.value.trim(),
            location: location.value.trim(),
            inheritSitePackages: inheritSitePackages.value,
            overrideExisting: overrideExisting.value,
            installSdk: true
          })
        )
      } else if (newKind.value === 'conda') {
        syncSelection(
          await window.api.pythonCreateEnv({
            kind: 'conda',
            condaPath: condaPath.value.trim(),
            condaName: condaName.value.trim(),
            pythonVersion: pythonVersion.value.trim(),
            overrideExisting: overrideExisting.value,
            installSdk: true
          })
        )
      } else {
        syncSelection(
          await window.api.pythonCreateEnv({
            kind: 'uv',
            uvPath: uvPath.value.trim(),
            pythonVersion: pythonVersion.value.trim(),
            location: location.value.trim(),
            inheritSitePackages: inheritSitePackages.value,
            overrideExisting: overrideExisting.value,
            installSdk: true
          })
        )
      }
      message.value = env.value?.gateOpen
        ? '环境已创建并安装 hivelogic'
        : env.value?.lastError || '环境已创建，请检查门禁'
    } else {
      {
        const hit = existingCandidates.value.find((c) => c.path === existingPath.value.trim())
        syncSelection(
          await window.api.pythonAddInterpreter({
            path: existingPath.value.trim(),
            kind: existingKind.value,
            label: hit?.label
          })
        )
      }
      message.value = env.value?.gateOpen
        ? '已添加并选用，环境合格'
        : env.value?.lastError || '已添加；若需算指标请安装 hivelogic 或改用隔离环境'
    }
    closeAddDialog()
    if (env.value?.gateOpen) await window.api.pythonStart()
  } catch (error) {
    addError.value = String(error)
  } finally {
    busy.value = false
  }
}

function resetProgress(op: 'install' | 'uninstall'): void {
  progressOp.value = op
  progressRunning.value = true
  progressLines.value = []
  message.value = ''
}

function appendProgressLine(line: string): void {
  const next = [...progressLines.value, line]
  progressLines.value = next.length > 80 ? next.slice(-80) : next
  void nextTick(() => {
    const el = progressLogEl.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

function onSdkProgress(payload: PythonSdkProgressPayload): void {
  if (payload.phase === 'start') {
    progressOp.value = payload.op
    progressLines.value = payload.line ? [payload.line] : []
    return
  }
  if (payload.line) appendProgressLine(payload.line)
  if (payload.phase === 'done' || payload.phase === 'error') {
    // keep log visible until busy clears in finally
  }
}

async function installSdk(): Promise<void> {
  busy.value = true
  resetProgress('install')
  try {
    syncSelection(await window.api.pythonInstallSdk())
    message.value = env.value?.gateOpen
      ? '安装完成，环境合格'
      : '安装结束，请查看右侧门禁状态'
    if (env.value?.gateOpen) await window.api.pythonStart()
  } catch (error) {
    message.value = String(error)
  } finally {
    busy.value = false
    progressRunning.value = false
  }
}

async function uninstallSdk(): Promise<void> {
  if (!selected.value?.isolated) return
  busy.value = true
  resetProgress('uninstall')
  try {
    syncSelection(await window.api.pythonUninstallSdk())
    message.value = '已卸载 hivelogic（可再次安装验收）'
  } catch (error) {
    message.value = String(error)
  } finally {
    busy.value = false
    progressRunning.value = false
  }
}

function updateCompactLayout(width: number): void {
  compactLayout.value = width < 720
}

watch(activeSection, (id) => {
  if (id === 'python' && !env.value) void refresh()
})

onMounted(() => {
  window.addEventListener('hivelogic:settings-section', onSettingsJump)
  unsubSdkProgress = window.api.onPythonSdkProgress(onSdkProgress)
  if (settingsRoot.value) {
    updateCompactLayout(settingsRoot.value.clientWidth)
    settingsResizeObserver = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width
      if (typeof w === 'number') updateCompactLayout(w)
    })
    settingsResizeObserver.observe(settingsRoot.value)
  }
  const fromHash = sectionFromHash()
  if (fromHash) selectSection(fromHash)
  else if (activeSection.value === 'python') void refresh()
})

onUnmounted(() => {
  window.removeEventListener('hivelogic:settings-section', onSettingsJump)
  unsubSdkProgress?.()
  unsubSdkProgress = null
  settingsResizeObserver?.disconnect()
  settingsResizeObserver = null
})
</script>

<template>
  <section ref="settingsRoot" class="settings" :class="{ compact: compactLayout }">
    <aside class="nav" aria-label="设置分类">
      <div class="nav-brand">设置</div>
      <nav class="nav-list">
        <button
          v-for="item in SECTIONS"
          :key="item.id"
          type="button"
          class="nav-item"
          :class="{ active: activeSection === item.id }"
          :title="item.hint"
          @click="selectSection(item.id)"
        >
          <span class="nav-title">{{ item.title }}</span>
          <span class="nav-hint">{{ item.hint }}</span>
        </button>
      </nav>
    </aside>

    <div class="pane">
      <header class="pane-head">
        <h1>{{ activeMeta.title }}</h1>
        <p class="muted">{{ activeMeta.hint }}</p>
      </header>

      <div v-show="activeSection === 'workspace'" class="pane-body">
        <p class="lead">当前打开的工作区路径（本机）。</p>
        <code class="block">{{ workspaceStore.workspacePath.value || '—' }}</code>
        <section class="dock-options" aria-label="视图打开位置">
          <h2>视图打开位置</h2>
          <p class="muted">{{ workspaceStore.workspacePath.value
            ? '仅影响新打开的视图。选择「记住上次位置」后，按最近一次手动移动的位置打开。'
            : '打开工作区后可单独设置此工作区的布局。' }}</p>
          <label v-for="(label, kind) in viewLabels" :key="kind">
            {{ label }}
            <select :aria-label="label + '打开位置'" :disabled="!workspaceStore.workspacePath.value"
              :value="dockLayout.preferences[kind]"
              @change="setPreference(kind, ($event.target as HTMLSelectElement).value)">
              <option v-for="zone in locations[kind]" :key="zone" :value="zone">{{ zoneLabels[zone] }}</option>
              <option value="last">记住上次位置</option>
            </select>
          </label>
          <p class="muted">重启后恢复文件标签、日志位置和底部面板布局。回测报告仅保留在本次会话中。</p>
        </section>
      </div>

      <div v-show="activeSection === 'editor'" class="pane-body">
        <section class="dock-options" aria-label="Python 静态检查">
          <h2>Python 静态检查</h2>
          <label>类型检查等级
            <select v-model="checkLevel" aria-label="类型检查等级">
              <option v-for="(label, key) in checkLevels" :key="key" :value="key">{{ label }}</option>
            </select>
          </label>
          <p class="muted">应用于所有工作区。关闭类型检查后仍会报告语法错误。</p>
        </section>
        <section class="dock-options" aria-label="文件保存">
          <h2>文件保存</h2>
          <label>自动保存
            <select v-model="saveSettings.mode" aria-label="自动保存">
              <option v-for="(label, mode) in modes" :key="mode" :value="mode">{{ label }}</option>
            </select>
          </label>
          <label v-if="saveSettings.mode === 'delay'">延迟（毫秒）
            <input type="number" min="100" max="60000" step="100" :value="saveSettings.delay"
              @change="setDelay(($event.target as HTMLInputElement).valueAsNumber)" />
          </label>
          <p class="muted">默认手动保存。按 ⌘ / Ctrl + S 保存当前文件，加按 Option / Alt 全部保存。</p>
          <p class="muted">保存后更新已启用的指标。策略回测需要手动运行。</p>
        </section>
      </div>

      <div v-show="activeSection === 'python'" id="python-env" class="pane-body wide">
        <p class="lead">
          登记本机解释器；安装 <code class="inline">hivelogic</code> 且门禁通过后才能跑指标。用 conda /
          uv 新建时，若本机没有所选版本，由该工具自行下载。
        </p>

        <div class="toolbar">
          <button type="button" class="icon-btn" title="添加解释器" :disabled="busy" @click="openAddDialog">
            +
          </button>
          <button
            type="button"
            class="icon-btn"
            title="从列表移除"
            :disabled="busy || !selected"
            @click="removeSelected"
          >
            −
          </button>
          <button type="button" class="text-btn" :disabled="busy" @click="refresh">刷新</button>
        </div>

        <div class="interp-layout">
          <ul class="interp-list" role="listbox" aria-label="已登记解释器">
            <li v-if="!interpreters.length" class="empty muted">尚无解释器。点击 + 新建或添加已有。</li>
            <li
              v-for="item in interpreters"
              :key="item.id"
              role="option"
              class="interp-item"
              :class="{
                active: selected?.id === item.id,
                current: item.path === env?.selectedPython
              }"
              @click="activateEntry(item)"
            >
              <div class="interp-top">
                <span class="interp-name">
                  <span
                    v-if="item.path === env?.selectedPython"
                    class="current-dot"
                    title="当前选用"
                  />
                  <span class="interp-label">{{ item.label }}</span>
                </span>
                <span class="badge" :class="gateStatusKind(item)">
                  {{ gateStatusLabel(item) }}
                </span>
              </div>
              <div class="interp-meta muted">
                {{ KIND_LABEL[item.kind] }} · {{ shortVersion(item.version) }}
              </div>
            </li>
          </ul>

          <div class="detail">
            <template v-if="selected">
              <div class="detail-status" :class="selectedStatusKind || undefined">
                <span class="badge" :class="selectedStatusKind || undefined">
                  {{ gateStatusLabel(selected) }}
                </span>
                <p class="detail-summary">{{ selectedStatusSummary }}</p>
              </div>

              <dl class="facts">
                <div class="fact">
                  <dt>路径</dt>
                  <dd>
                    <code class="block">{{ selected.path }}</code>
                  </dd>
                </div>
                <div class="fact">
                  <dt>类型</dt>
                  <dd>{{ KIND_LABEL[selected.kind] }}</dd>
                </div>
                <div class="fact">
                  <dt>版本</dt>
                  <dd>{{ selected.version || '—' }}</dd>
                </div>
                <div class="fact">
                  <dt>可安装 hivelogic</dt>
                  <dd>{{ selected.isolated ? '是' : '否（请改用 venv / conda / uv）' }}</dd>
                </div>
              </dl>

              <div class="actions">
                <button
                  type="button"
                  class="primary"
                  :disabled="busy || !selected.isolated"
                  :title="selected.isolated ? '' : '请先使用隔离环境（venv / conda / uv）'"
                  @click="installSdk"
                >
                  {{ selected.gateOk ? '升级 hivelogic' : '安装/升级 hivelogic' }}
                </button>
                <button
                  type="button"
                  class="text-btn"
                  :disabled="busy || !selected.isolated"
                  title="从当前环境卸载 hivelogic 包（便于反复测试安装）"
                  @click="uninstallSdk"
                >
                  卸载 hivelogic
                </button>
              </div>

              <div v-if="progressOp" class="progress-panel" aria-live="polite">
                <div class="progress-head">
                  <span v-if="progressRunning" class="progress-spinner" aria-hidden="true" />
                  <span class="progress-title">{{ progressHeadline }}</span>
                </div>
                <div v-if="progressRunning" class="progress-track">
                  <div class="progress-indeterminate" />
                </div>
                <pre ref="progressLogEl" class="progress-log">{{ progressLines.join('\n') }}</pre>
              </div>

              <details v-if="selectedRawErrors && !selected.gateOk && !progressRunning" class="raw-errors">
                <summary>技术详情</summary>
                <pre>{{ selectedRawErrors }}</pre>
              </details>

              <p v-if="env?.packageRoot" class="muted tiny sdk-root">SDK：{{ env.packageRoot }}</p>
            </template>
            <p v-else class="muted">选择左侧列表中的解释器以查看详情。</p>
          </div>
        </div>

        <p v-if="message && !progressRunning" class="msg">{{ message }}</p>
      </div>

      <div v-show="activeSection === 'appearance'" class="pane-body">
        <p class="lead muted">主题与强调色即将提供。</p>
      </div>

      <div v-show="activeSection === 'shortcuts'" class="pane-body">
        <section class="dock-options" aria-label="Python 代码导航">
          <h2>Python 代码导航</h2>
          <p>转到定义　F12 或 ⌘ / Ctrl + 单击</p>
          <p>内联查看定义　Option / Alt + F12 或 ⌘ / Ctrl + Alt + 单击，Esc 关闭</p>
          <p>快速打开　⌘ / Ctrl + P　　工作区搜索　⌘ / Ctrl + Shift + F</p>
          <p>最大化或还原编辑区　⌘ / Ctrl + Alt + E 或 Ctrl + F11</p>
          <p>查找引用　Shift + F12</p>
          <p>当前文件符号　⌘ / Ctrl + Shift + O</p>
          <p>前后导航　Mac 使用 Ctrl + − 和 Ctrl + Shift + −，Windows 使用 Alt + ← / →</p>
          <p>上一个 / 下一个问题　Shift + F8 / F8</p>
        </section>
      </div>
    </div>

    <div v-if="showAdd" class="modal-root" @click.self="closeAddDialog">
      <div class="modal" role="dialog" aria-labelledby="add-interp-title">
        <header class="modal-head">
          <h2 id="add-interp-title">添加 Python 解释器</h2>
        </header>

        <div class="modal-body">
          <div class="form-row">
            <span class="form-label">Environment</span>
            <div class="radios">
              <label>
                <input v-model="addMode" type="radio" value="new" />
                Generate new
              </label>
              <label>
                <input v-model="addMode" type="radio" value="existing" />
                Select existing
              </label>
            </div>
          </div>

          <template v-if="addMode === 'new'">
            <div class="form-row">
              <label class="form-label" for="new-kind">Type</label>
              <select id="new-kind" v-model="newKind">
                <option value="venv">Virtualenv</option>
                <option value="conda">Conda</option>
                <option value="uv">uv</option>
              </select>
            </div>

            <!-- Virtualenv：Base Python + Location -->
            <template v-if="newKind === 'venv'">
              <div class="form-row">
                <label class="form-label" for="base-py">Base Python</label>
                <div class="path-row">
                  <select id="base-py" v-model="basePython">
                    <option disabled value="">选择 base…</option>
                    <option v-for="b in env?.discoveredBases || []" :key="b" :value="b">{{ b }}</option>
                  </select>
                  <button type="button" class="text-btn" @click="browseBase">浏览…</button>
                </div>
              </div>
              <div class="form-row">
                <label class="form-label" for="loc">Location</label>
                <div class="path-row">
                  <input
                    id="loc"
                    v-model="location"
                    type="text"
                    spellcheck="false"
                    :class="{ invalid: locationOccupied && !overrideExisting }"
                  />
                  <button type="button" class="text-btn" @click="browseLocation">浏览…</button>
                </div>
              </div>
              <label class="check-row">
                <input v-model="inheritSitePackages" type="checkbox" />
                Inherit packages from base interpreter
              </label>
            </template>

            <!-- Conda：Python version + Name + Path to conda -->
            <template v-else-if="newKind === 'conda'">
              <div class="form-row">
                <label class="form-label" for="py-ver">Python version</label>
                <select id="py-ver" v-model="pythonVersion" :disabled="versionsLoading || !versionOptions.length">
                  <option v-if="versionsLoading" value="">探测中…</option>
                  <option v-else-if="!versionOptions.length" value="">无可用版本</option>
                  <option v-for="v in versionOptions" :key="v" :value="v">{{ v }}</option>
                </select>
              </div>
              <div class="form-row">
                <label class="form-label" for="conda-name">Name</label>
                <input id="conda-name" v-model="condaName" type="text" spellcheck="false" />
              </div>
              <div class="form-row">
                <label class="form-label" for="conda-path">Path to conda</label>
                <div class="path-row">
                  <input id="conda-path" v-model="condaPath" type="text" spellcheck="false" />
                  <button type="button" class="text-btn" @click="browseConda">浏览…</button>
                </div>
              </div>
            </template>

            <!-- uv：Python version + Path to uv + Location -->
            <template v-else>
              <div class="form-row">
                <label class="form-label" for="uv-py-ver">Python version</label>
                <select
                  id="uv-py-ver"
                  v-model="pythonVersion"
                  :disabled="versionsLoading || !versionOptions.length"
                >
                  <option v-if="versionsLoading" value="">探测中…</option>
                  <option v-else-if="!versionOptions.length" value="">无可用版本</option>
                  <option v-for="v in versionOptions" :key="v" :value="v">{{ v }}</option>
                </select>
              </div>
              <div class="form-row">
                <label class="form-label" for="uv-path">Path to uv</label>
                <div class="path-row">
                  <input id="uv-path" v-model="uvPath" type="text" spellcheck="false" />
                  <button type="button" class="text-btn" @click="browseUv">浏览…</button>
                </div>
              </div>
              <div class="form-row">
                <label class="form-label" for="uv-loc">Location</label>
                <div class="path-row">
                  <input
                    id="uv-loc"
                    v-model="location"
                    type="text"
                    spellcheck="false"
                    :class="{ invalid: locationOccupied && !overrideExisting }"
                  />
                  <button type="button" class="text-btn" @click="browseLocation">浏览…</button>
                </div>
              </div>
              <label class="check-row">
                <input v-model="inheritSitePackages" type="checkbox" />
                Inherit packages from base interpreter
              </label>
            </template>
          </template>

          <template v-else>
            <div class="form-row">
              <label class="form-label" for="ex-kind">Type</label>
              <select id="ex-kind" v-model="existingKind">
                <option value="python">Python</option>
                <option value="venv">Virtualenv</option>
                <option value="conda">Conda</option>
                <option value="uv">uv</option>
              </select>
            </div>

            <!-- 裸 Python：探测系统/Homebrew 解释器 -->
            <template v-if="existingKind === 'python'">
              <div class="form-row">
                <label class="form-label" for="ex-py">Python path</label>
                <div class="path-row">
                  <select
                    id="ex-py"
                    v-model="existingPath"
                    :disabled="existingLoading || !existingCandidates.length"
                  >
                    <option v-if="existingLoading" value="">探测中…</option>
                    <option v-else-if="!existingCandidates.length" value="">无可用解释器</option>
                    <option v-for="c in existingCandidates" :key="c.path" :value="c.path">
                      {{ c.label }}
                    </option>
                  </select>
                  <button type="button" class="text-btn" @click="browseExisting">浏览…</button>
                </div>
              </div>
            </template>

            <!-- Virtualenv：探测 .venv + 可浏览 -->
            <template v-else-if="existingKind === 'venv'">
              <div class="form-row">
                <label class="form-label" for="ex-venv">Environment</label>
                <div class="path-row">
                  <select id="ex-venv" v-model="existingPath" :disabled="existingLoading">
                    <option v-if="existingLoading" value="">探测中…</option>
                    <option v-if="!existingLoading && !existingCandidates.length" value="">
                      未自动找到，请浏览…
                    </option>
                    <option v-for="c in existingCandidates" :key="c.path" :value="c.path">
                      {{ c.label }}
                    </option>
                  </select>
                  <button type="button" class="text-btn" @click="browseExisting">浏览…</button>
                </div>
              </div>
            </template>

            <!-- Conda：Path to conda + Environment 列表 -->
            <template v-else-if="existingKind === 'conda'">
              <div class="form-row">
                <label class="form-label" for="ex-conda-path">Path to conda</label>
                <div class="path-row">
                  <input id="ex-conda-path" v-model="condaPath" type="text" spellcheck="false" />
                  <button type="button" class="text-btn" @click="browseConda">浏览…</button>
                </div>
              </div>
              <div class="form-row">
                <label class="form-label" for="ex-conda-env">Environment</label>
                <select
                  id="ex-conda-env"
                  v-model="existingPath"
                  :disabled="existingLoading || !existingCandidates.length"
                >
                  <option v-if="existingLoading" value="">探测中…</option>
                  <option v-else-if="!existingCandidates.length" value="">无 conda 环境</option>
                  <option v-for="c in existingCandidates" :key="c.path" :value="c.path">
                    {{ c.label }}
                  </option>
                </select>
              </div>
            </template>

            <!-- uv：Path to uv + Environment -->
            <template v-else>
              <div class="form-row">
                <label class="form-label" for="ex-uv-path">Path to uv</label>
                <div class="path-row">
                  <input id="ex-uv-path" v-model="uvPath" type="text" spellcheck="false" />
                  <button type="button" class="text-btn" @click="browseUv">浏览…</button>
                </div>
              </div>
              <div class="form-row">
                <label class="form-label" for="ex-uv-env">Environment</label>
                <div class="path-row">
                  <select id="ex-uv-env" v-model="existingPath" :disabled="existingLoading">
                    <option v-if="existingLoading" value="">探测中…</option>
                    <option v-if="!existingLoading && !existingCandidates.length" value="">
                      未自动找到，请浏览…
                    </option>
                    <option v-for="c in existingCandidates" :key="c.path" :value="c.path">
                      {{ c.label }}
                    </option>
                  </select>
                  <button type="button" class="text-btn" @click="browseExisting">浏览…</button>
                </div>
              </div>
            </template>

            <p v-if="existingError && !existingLoading" class="muted tiny existing-hint">
              {{ existingError }}
            </p>
          </template>

          <div v-if="addError || (locationOccupied && addMode === 'new' && newKind !== 'conda')" class="alert">
            <div>{{ addError || '目标位置已有环境' }}</div>
            <div class="alert-actions">
              <button
                v-if="locationOccupied && (newKind === 'venv' || newKind === 'uv')"
                type="button"
                class="link-btn"
                @click="overrideExisting = true"
              >
                Override existing environment
              </button>
              <button
                v-if="locationOccupied"
                type="button"
                class="link-btn"
                @click="switchToSelectExisting()"
              >
                Select existing interpreter
              </button>
            </div>
          </div>
        </div>

        <footer class="modal-foot">
          <button type="button" class="text-btn" :disabled="busy" @click="closeAddDialog">Cancel</button>
          <button
            type="button"
            class="primary"
            :disabled="busy || !canConfirmAdd"
            @click="confirmAdd"
          >
            OK
          </button>
        </footer>
      </div>
    </div>
  </section>
</template>

<style scoped>
.settings {
  position: relative;
  display: flex;
  height: 100%;
  min-height: 0;
  background: var(--bg-app);
  color: var(--text);
}

.nav {
  width: 168px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px 10px;
  border-right: 1px solid var(--border-soft);
  background: var(--bg-panel);
}

.nav-brand {
  padding: 4px 10px 12px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.nav-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  width: 100%;
  margin: 0;
  padding: 10px 12px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.nav-item:hover {
  background: var(--bg-hover);
}

.nav-item.active {
  background: var(--bg-active, var(--bg-elevated));
}

.nav-title {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-strong);
}

.nav-hint {
  font-size: 11px;
  color: var(--text-muted);
}

.pane {
  flex: 1;
  min-width: 0;
  overflow: auto;
  padding: 20px 22px 28px;
}

.pane-head {
  margin-bottom: 20px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--border-soft);
}

.pane-head h1 {
  margin: 0 0 6px;
  font-size: 22px;
  font-weight: 600;
  color: var(--text-strong);
}

.muted {
  color: var(--text-muted);
}

.tiny {
  font-size: 11px;
}

.pane-head p {
  margin: 0;
  font-size: 13px;
}

.pane-body {
  max-width: none;
}

.dock-options { max-width: 560px; margin-top: 28px; font-size: 13px }
.dock-options h2 { font-size: 15px; font-weight: 600 }
.dock-options p { line-height: 1.6 }
.dock-options label { display: flex; align-items: center; justify-content: space-between;
  flex-wrap: wrap; gap: 8px; padding: 10px 0; border-bottom: 1px solid var(--border-soft) }
.dock-options select { width: min(180px, 100%); font: inherit; color: var(--text-strong);
  background: var(--bg-elevated); padding: 6px 8px; border: 1px solid var(--border-soft); border-radius: 5px }
.pane-body.wide {
  max-width: none;
}

.lead {
  margin: 0 0 16px;
  font-size: 13px;
  line-height: 1.5;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 12px;
}

.icon-btn,
.text-btn,
.actions button,
.modal-foot button {
  font: inherit;
  cursor: pointer;
  border-radius: 6px;
  border: 1px solid var(--border-soft);
  background: var(--bg-elevated);
  color: var(--text-strong);
}

.icon-btn {
  width: 32px;
  height: 28px;
  padding: 0;
  font-size: 16px;
  line-height: 1;
}

.text-btn {
  padding: 5px 10px;
  font-size: 12px;
}

.icon-btn:disabled,
.text-btn:disabled,
.actions button:disabled,
.modal-foot button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.primary {
  background: #0078d4 !important;
  border-color: #0078d4 !important;
  color: #fff !important;
  padding: 7px 14px;
}

.interp-layout {
  display: grid;
  grid-template-columns: minmax(180px, 0.9fr) minmax(240px, 1.3fr);
  gap: 12px;
  align-items: start;
}

.progress-panel {
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-soft);
  background: var(--bg-elevated);
}

.progress-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.progress-spinner {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid rgba(0, 120, 212, 0.25);
  border-top-color: #0078d4;
  animation: spin 0.8s linear infinite;
  flex-shrink: 0;
}

.progress-title {
  font-size: 12px;
  color: var(--text-strong);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.progress-track {
  height: 3px;
  border-radius: 999px;
  background: rgba(0, 120, 212, 0.15);
  overflow: hidden;
  margin-bottom: 8px;
}

.progress-indeterminate {
  width: 40%;
  height: 100%;
  border-radius: inherit;
  background: #0078d4;
  animation: indeterminate 1.2s ease-in-out infinite;
}

.progress-log {
  margin: 0;
  max-height: 140px;
  overflow: auto;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--bg-panel);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.4;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text-muted);
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes indeterminate {
  0% {
    transform: translateX(-120%);
  }
  100% {
    transform: translateX(320%);
  }
}

.interp-list {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--bg-panel);
  max-height: 420px;
  overflow: auto;
}

.interp-item {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-soft);
  cursor: pointer;
}

.interp-item:last-child {
  border-bottom: none;
}

.interp-item:hover {
  background: var(--bg-hover);
}

.interp-item.active {
  background: var(--bg-active, var(--bg-elevated));
}

.interp-item.current:not(.active) {
  box-shadow: inset 2px 0 0 #0078d4;
}

.interp-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.interp-name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.current-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: #0078d4;
}

.interp-label {
  font-weight: 600;
  color: var(--text-strong);
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.interp-meta {
  font-size: 11px;
  margin-top: 3px;
}

.badge {
  flex-shrink: 0;
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 999px;
  border: 1px solid var(--border-soft);
}

.badge.ok {
  color: #3dd68c;
  border-color: rgba(61, 214, 140, 0.4);
}

.badge.missing-sdk {
  color: #e6c07b;
  border-color: rgba(230, 192, 123, 0.45);
}

.badge.not-installable {
  color: #f07178;
  border-color: rgba(240, 113, 120, 0.4);
}

.empty {
  padding: 16px;
  font-size: 13px;
}

.detail {
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--bg-panel);
  padding: 14px 16px;
  min-height: 200px;
}

.detail-status {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 14px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-soft);
}

.detail-summary {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--text-strong);
}

.facts {
  margin: 0 0 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.raw-errors {
  margin-top: 14px;
  font-size: 12px;
  color: var(--text-muted);
}

.raw-errors summary {
  cursor: pointer;
  user-select: none;
}

.raw-errors pre {
  margin: 8px 0 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--bg-elevated);
  font-family: var(--font-mono);
  font-size: 11px;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 140px;
  overflow: auto;
}

.sdk-root {
  margin: 14px 0 0;
  word-break: break-all;
}

.fact dt {
  margin: 0 0 4px;
  font-size: 11px;
  color: var(--text-muted);
}

.fact dd {
  margin: 0;
  font-size: 13px;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

code.block {
  display: block;
  padding: 8px 10px;
  border-radius: 4px;
  background: var(--bg-elevated);
  font-family: var(--font-mono);
  font-size: 12px;
  word-break: break-all;
}

code.inline {
  padding: 1px 5px;
  border-radius: 3px;
  background: var(--bg-elevated);
  font-family: var(--font-mono);
  font-size: 12px;
}

.ok {
  color: #3dd68c;
  font-weight: 500;
}

.bad {
  color: #f07178;
  font-weight: 500;
}

.msg {
  margin-top: 14px;
  font-size: 12px;
}

.msg.warn {
  color: #e6a23c;
}

.modal-root {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.45);
  padding: 24px;
}

.modal {
  width: min(520px, 100%);
  border-radius: 10px;
  border: 1px solid var(--border-soft);
  background: var(--bg-panel);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
}

.modal-head {
  padding: 14px 16px;
  border-bottom: 1px solid var(--border-soft);
}

.modal-head h2 {
  margin: 0;
  font-size: 15px;
  color: var(--text-strong);
}

.modal-body {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.form-row {
  display: grid;
  grid-template-columns: 110px 1fr;
  gap: 10px;
  align-items: center;
}

.form-label {
  font-size: 12px;
  color: var(--text-muted);
}

.radios {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 13px;
}

.radios label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}

.path-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.path-row input,
.path-row select,
.form-row > select,
.form-row > input {
  flex: 1;
  min-width: 0;
  width: 100%;
  font: inherit;
  padding: 7px 10px;
  border-radius: 6px;
  border: 1px solid var(--border-soft);
  background: var(--bg-elevated);
  color: var(--text-strong);
  box-sizing: border-box;
}

.path-row input.invalid,
.form-row > input.invalid {
  border-color: #f07178;
}

.check-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: 120px;
  font-size: 12px;
  color: var(--text);
  cursor: pointer;
}

.alert {
  padding: 8px 10px;
  border-radius: 6px;
  background: rgba(240, 113, 120, 0.12);
  color: #f07178;
  font-size: 12px;
}

.alert-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 8px;
}

.link-btn {
  margin: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: #59a5f0;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  text-decoration: underline;
}

.link-btn:hover {
  color: #7eb8f5;
}

.existing-hint {
  margin: 0 0 0 120px;
}

.modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px 16px;
}

/* 按设置页容器宽度切换（侧栏展开时仍生效） */
.settings.compact {
  flex-direction: column;
}

.settings.compact .nav {
  width: 100%;
  flex-direction: row;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-right: none;
  border-bottom: 1px solid var(--border-soft);
  overflow-x: auto;
}

.settings.compact .nav-brand {
  display: none;
}

.settings.compact .nav-list {
  flex-direction: row;
  flex-wrap: nowrap;
  gap: 4px;
}

.settings.compact .nav-item {
  width: auto;
  padding: 6px 10px;
}

.settings.compact .nav-hint {
  display: none;
}

.settings.compact .pane {
  padding: 14px 14px 20px;
}

.settings.compact .pane-head {
  margin-bottom: 12px;
  padding-bottom: 10px;
}

.settings.compact .pane-head h1 {
  font-size: 18px;
}

.settings.compact .interp-layout {
  grid-template-columns: 1fr;
}

.settings.compact .interp-list {
  max-height: 180px;
}

.settings.compact .form-row {
  grid-template-columns: 1fr;
}

.settings.compact .check-row,
.settings.compact .existing-hint {
  margin-left: 0;
}
</style>

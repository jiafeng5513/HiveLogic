<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { workspaceStore } from '../stores/workspace'
import type { PythonEnvInfo } from '../../../shared/ipc'

type SectionId = 'workspace' | 'python' | 'appearance' | 'shortcuts'

const SECTIONS: { id: SectionId; title: string; hint: string }[] = [
  { id: 'workspace', title: '工作区', hint: '当前打开的目录' },
  { id: 'python', title: 'Python 环境', hint: '解释器与 hivelogic' },
  { id: 'appearance', title: '外观', hint: '即将提供' },
  { id: 'shortcuts', title: '快捷键', hint: '即将提供' }
]

const activeSection = ref<SectionId>('workspace')
const env = ref<PythonEnvInfo | null>(null)
const busy = ref(false)
const message = ref('')
const selectedCandidate = ref('')

const activeMeta = computed(() => SECTIONS.find((s) => s.id === activeSection.value)!)

function selectSection(id: SectionId): void {
  activeSection.value = id
  if (id === 'python') {
    void refresh()
  }
}

function sectionFromHash(): SectionId | null {
  const raw = (window.location.hash || '').replace(/^#/, '')
  if (raw === 'python-env' || raw === 'python') return 'python'
  if (raw === 'workspace' || raw === 'appearance' || raw === 'shortcuts') return raw
  return null
}

function onSettingsJump(ev: Event): void {
  const detail = (ev as CustomEvent<string>).detail
  if (detail === 'python' || detail === 'python-env') {
    selectSection('python')
  }
}

async function refresh(): Promise<void> {
  busy.value = true
  message.value = ''
  try {
    env.value = await window.api.pythonProbeEnv()
    selectedCandidate.value = env.value.selectedPython || env.value.candidates[0] || ''
  } catch (error) {
    message.value = String(error)
  } finally {
    busy.value = false
  }
}

async function selectInterpreter(): Promise<void> {
  if (!selectedCandidate.value) return
  busy.value = true
  message.value = ''
  try {
    env.value = await window.api.pythonSelectInterpreter(selectedCandidate.value)
    message.value = env.value.gateOpen
      ? '已选择，环境合格'
      : env.value.lastError || '已选择，但环境不合格'
  } catch (error) {
    message.value = String(error)
  } finally {
    busy.value = false
  }
}

async function createVenv(): Promise<void> {
  busy.value = true
  message.value = '正在创建 venv 并安装 SDK…'
  try {
    const base = selectedCandidate.value || undefined
    env.value = await window.api.pythonCreateVenv(base)
    selectedCandidate.value = env.value.selectedPython || ''
    message.value = env.value.gateOpen
      ? 'venv 已创建并安装 hivelogic'
      : env.value.lastError || 'venv 已创建，请检查 doctor'
    await window.api.pythonStart()
  } catch (error) {
    message.value = String(error)
  } finally {
    busy.value = false
  }
}

async function installSdk(): Promise<void> {
  busy.value = true
  message.value = '正在安装/升级 hivelogic…'
  try {
    env.value = await window.api.pythonInstallSdk()
    message.value = env.value.gateOpen
      ? '安装完成，环境合格'
      : env.value.lastError || '安装完成，请检查 doctor'
    if (env.value.gateOpen) await window.api.pythonStart()
  } catch (error) {
    message.value = String(error)
  } finally {
    busy.value = false
  }
}

watch(activeSection, (id) => {
  if (id === 'python' && !env.value) void refresh()
})

onMounted(() => {
  window.addEventListener('hivelogic:settings-section', onSettingsJump)
  const fromHash = sectionFromHash()
  if (fromHash) {
    selectSection(fromHash)
  } else if (activeSection.value === 'python') {
    void refresh()
  }
})

onUnmounted(() => {
  window.removeEventListener('hivelogic:settings-section', onSettingsJump)
})
</script>

<template>
  <section class="settings">
    <aside class="nav" aria-label="设置分类">
      <div class="nav-brand">设置</div>
      <nav class="nav-list">
        <button
          v-for="item in SECTIONS"
          :key="item.id"
          type="button"
          class="nav-item"
          :class="{ active: activeSection === item.id }"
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
      </div>

      <div v-show="activeSection === 'python'" id="python-env" class="pane-body">
        <p class="lead">
          有
          <code class="inline">sdk/.venv</code>
          时会自动选中；否则请在此创建或选择解释器。系统 Python 可作创建 venv 的 base，但禁止直接向其中安装包。
        </p>

        <div class="field">
          <label for="py-candidate">候选解释器</label>
          <select
            id="py-candidate"
            v-model="selectedCandidate"
            :disabled="busy || !env?.candidates?.length"
          >
            <option v-if="!env?.candidates?.length" value="">
              （无候选 — 请安装 Python 或创建 venv）
            </option>
            <option v-for="c in env?.candidates || []" :key="c" :value="c">{{ c }}</option>
          </select>
        </div>

        <div class="actions">
          <button type="button" :disabled="busy" @click="refresh">刷新探测</button>
          <button type="button" :disabled="busy || !selectedCandidate" @click="selectInterpreter">
            选用当前
          </button>
          <button type="button" class="primary" :disabled="busy" @click="createVenv">
            一键创建 venv
          </button>
          <button type="button" :disabled="busy || !env?.selectedPython" @click="installSdk">
            安装/升级 hivelogic
          </button>
        </div>

        <dl class="facts">
          <div class="fact">
            <dt>当前解释器</dt>
            <dd>
              <code class="block">{{ env?.selectedPython || '—' }}</code>
            </dd>
          </div>
          <div class="fact">
            <dt>SDK 包根</dt>
            <dd>
              <code class="block">{{ env?.packageRoot || '—' }}</code>
            </dd>
          </div>
          <div class="fact">
            <dt>门禁</dt>
            <dd>
              <span :class="env?.gateOpen ? 'ok' : 'bad'">
                {{ env?.gateOpen ? '合格' : '未通过' }}
              </span>
            </dd>
          </div>
          <div class="fact">
            <dt>doctor</dt>
            <dd>
              <code v-if="env?.doctor" class="block doctor">
                py={{ env.doctor.python }} · sdk={{ env.doctor.sdkVersion || 'null' }} · numpy={{
                  env.doctor.numpy
                }}
                · runtime={{ env.doctor.runtimeDeps }} · venv={{ env.doctor.isVenv }} · errors={{
                  (env.doctor.errors || []).join('|') || 'none'
                }}
              </code>
              <span v-else class="muted">—</span>
            </dd>
          </div>
        </dl>

        <p v-if="message" class="msg">{{ message }}</p>
        <p v-else-if="env?.lastError" class="msg warn">{{ env.lastError }}</p>
      </div>

      <div v-show="activeSection === 'appearance'" class="pane-body">
        <p class="lead muted">主题与强调色即将提供。</p>
      </div>

      <div v-show="activeSection === 'shortcuts'" class="pane-body">
        <p class="lead muted">全局与图表快捷键一览即将提供。</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.settings {
  display: flex;
  height: 100%;
  min-height: 0;
  background: var(--bg-app);
  color: var(--text);
}

.nav {
  width: 220px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 20px 12px;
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
  color: var(--text-strong);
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
  padding: 28px 36px 40px;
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

.pane-head .muted,
.muted {
  color: var(--text-muted);
}

.pane-head p {
  margin: 0;
  font-size: 13px;
}

.pane-body {
  max-width: 720px;
}

.lead {
  margin: 0 0 16px;
  font-size: 13px;
  line-height: 1.5;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 14px;
}

.field label {
  font-size: 12px;
  color: var(--text-muted);
}

select {
  font: inherit;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid var(--border-soft);
  background: var(--bg-elevated);
  color: var(--text-strong);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 20px;
}

.actions button {
  font: inherit;
  padding: 7px 12px;
  border-radius: 6px;
  border: 1px solid var(--border-soft);
  background: var(--bg-elevated);
  color: var(--text-strong);
  cursor: pointer;
}

.actions button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.actions button.primary {
  background: #0078d4;
  border-color: #0078d4;
  color: #fff;
}

.facts {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.fact dt {
  margin: 0 0 4px;
  font-size: 11px;
  color: var(--text-muted);
}

.fact dd {
  margin: 0;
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

code.doctor {
  line-height: 1.45;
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

@media (max-width: 720px) {
  .settings {
    flex-direction: column;
  }

  .nav {
    width: 100%;
    border-right: none;
    border-bottom: 1px solid var(--border-soft);
    padding: 12px;
  }

  .nav-list {
    flex-direction: row;
    flex-wrap: wrap;
  }

  .nav-item {
    width: auto;
  }

  .nav-hint {
    display: none;
  }

  .pane {
    padding: 20px 16px 32px;
  }
}
</style>

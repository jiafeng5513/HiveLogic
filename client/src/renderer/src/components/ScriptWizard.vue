<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { scriptFilename, indicatorSource, strategySource, type StrategyOptions } from '@shared/scriptTemplate'
import { workspaceStore } from '../stores/workspace'

const props = defineProps<{ folder: 'indicators' | 'strategies'; subdir?: string }>()
const prefix = props.subdir ? props.subdir + '/' : ''
const indicator = props.folder === 'indicators'
const label = indicator ? '指标' : '策略'
const files = computed(() => workspaceStore.state[props.folder])
const emit = defineEmits<{ close: [] }>()
const root = workspaceStore.workspacePath.value
const dialog = ref<HTMLDialogElement>()
const busy = ref(false)
const error = ref('')
const options = reactive<StrategyOptions>({
  name: '我的' + label, template: 'change',
  parameters: false, observations: false, checks: false, reasons: false
})
const snippets = [
  ['parameters', '参数声明', '回看根数'],
  ['observations', '观测值', 'ctx.record.observe'],
  ['checks', '条件记录', 'ctx.record.check'],
  ['reasons', '交易理由', 'reason']
] as const
function nextFilename() {
  const names = new Set(files.value.map(file => file.name.toLowerCase()))
  const stem = indicator ? 'my_indicator' : 'my_strategy'
  let candidate = stem + '.py'
  for (let i = 2; names.has(prefix.toLowerCase() + candidate); i++) candidate = stem + '_' + i + '.py'
  return candidate
}
const filename = ref(nextFilename())
const source = computed(() => indicator ? indicatorSource(options) : strategySource(options))
const validation = computed(() => {
  if (!options.name.trim()) return '请输入' + label + '名称'
  try {
    const name = prefix + scriptFilename(filename.value)
    if (files.value.some(file => file.name.toLowerCase() === name.toLowerCase())) return name + ' 已存在，请更换文件名'
  } catch (e) { return (e as Error).message }
  return ''
})
const target = computed(() => props.folder + '/' + prefix + (validation.value ? '' : scriptFilename(filename.value)))
watch(filename, () => { error.value = '' })
watch(workspaceStore.workspacePath, () => emit('close'))
onMounted(() => dialog.value?.showModal())

async function create() {
  if (busy.value || validation.value || root !== workspaceStore.workspacePath.value) return
  busy.value = true
  error.value = ''
  try {
    const file = await window.api.createScript(root, props.folder, scriptFilename(filename.value), source.value, props.subdir)
    if (root !== workspaceStore.workspacePath.value) return
    workspaceStore.openEditorFile(file.path)
    emit('close')
    await workspaceStore.refreshWorkspaceLists()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" aria-labelledby="wizard-title" @cancel.prevent="!busy && emit('close')">
      <form @submit.prevent="create">
        <header>
          <h2 id="wizard-title">新建{{ label }}</h2>
          <button type="button" aria-label="关闭" :disabled="busy" @click="emit('close')">×</button>
        </header>
        <main>
          <fieldset :disabled="busy">
            <label>{{ label }}名称<input v-model="options.name" maxlength="80" autofocus /></label>
            <label>文件名<input v-model="filename" spellcheck="false" /></label>
            <label>基础模板
              <select v-model="options.template">
                <option value="change">{{ indicator ? '最简示例 · 简单均线' : '最简示例 · 收盘涨跌' }}</option>
                <option value="breakout">{{ indicator ? '收盘突破 · 标记突破点' : '区间突破 · 前高前低' }}</option>
              </select>
            </label>
            <h3>可选代码</h3>
            <label v-for="[key, title, hint] in (indicator ? snippets.slice(0, 1) : snippets)" :key="key" class="option">
              <input v-model="options[key]" type="checkbox" />{{ title }}<small>{{ hint }}</small>
            </label>
          </fieldset>
          <section>
            <div class="path">源码预览　{{ target }}</div>
            <pre><code>{{ source }}</code></pre>
          </section>
        </main>
        <footer>
          <span v-if="validation || error" role="alert">{{ validation || error }}</span>
          <span v-else>创建后可直接编辑 Python 文件。</span>
          <button type="button" :disabled="busy" @click="emit('close')">取消</button>
          <button class="primary" type="submit" :disabled="busy || !!validation">{{ busy ? '创建中…' : '创建并打开' }}</button>
        </footer>
      </form>
    </dialog>
  </Teleport>
</template>

<style scoped>
dialog { padding: 0; width: min(880px, 94vw); max-height: 92vh; margin: auto; color: var(--text); background: var(--bg-panel); border: 1px solid var(--border-soft); border-radius: 9px; box-shadow: 0 14px 52px #0007; font-size: 13px; -webkit-app-region: no-drag }
dialog::backdrop { background: #0007 }
header, footer, .option { display: flex; align-items: center; gap: 10px }
header, footer { padding: 12px 18px }
h2 { margin: 0 auto 0 0; font-size: 15px; color: var(--text-strong) }
h3 { margin: 20px 0 6px; font-size: 13px }
main { display: grid; grid-template-columns: 244px minmax(0, 1fr); border-block: 1px solid var(--border-soft) }
fieldset { margin: 0; padding: 18px; min-width: 0; border: none }
button, input, select { color: inherit; background: var(--bg-active); font: inherit; border: 1px solid var(--border-soft); padding: 6px 10px; border-radius: 4px }
input:not([type=checkbox]), select { display: block; box-sizing: border-box; width: 100%; margin: 5px 0 13px }
.option { padding: 6px 0; cursor: pointer }
small { margin-left: auto }
small, footer span, .path { color: var(--text-muted); font-size: 12px }
section { display: flex; flex-direction: column; min-width: 0; height: min(55vh, 510px); min-height: 100%; background: var(--bg-active) }
.path { padding: 10px 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
pre { margin: 0; padding: 12px 16px; overflow: auto; user-select: text; font: 12px/1.65 Menlo, Consolas, monospace; border-top: 1px solid var(--border-soft) }
footer span { margin-right: auto; overflow-wrap: anywhere }
[role=alert] { color: #f08080 }
button { white-space: nowrap; cursor: pointer }
button:disabled { opacity: .5; cursor: default }
header button { font-size: 18px; border: none; background: transparent; padding: 0 5px }
.primary { color: white; background: var(--accent) }
@media (max-width: 660px) {
  main { grid-template-columns: 1fr }
  section { min-height: 220px; height: 38vh }
}
</style>

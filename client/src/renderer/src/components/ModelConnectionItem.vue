<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { createIcon } from '@tradecanvas/chart/widget'
import { services, type Action, type State } from '../../../shared/agent/providers'

const props = defineProps<{
  connection: State['connections'][number]
  expanded: boolean
  secure: boolean
  busy: boolean
  testing: boolean
  notice: string
}>()
const emit = defineEmits<{
  toggle: []
  request: [action: Action, success?: string]
  cancel: []
}>()

const service = computed(() => services[props.connection.provider])
const key = ref('')
const model = ref(props.connection.model)
const removing = ref(false)
const changed = computed(() => props.connection.model !== model.value.trim())
const status = computed(() => {
  const c = props.connection
  if (props.testing) return '验证中…'
  if (!c.enabled) return '已停用'
  if (c.check?.tools) return '工具已验证'
  if (c.check?.answer) return '回答已验证'
  if (c.check?.authenticated) return '已认证'
  return '待验证'
})
watch(() => props.connection.model, value => { model.value = value })
watch(() => props.expanded, () => {
  key.value = ''
  removing.value = false
})
function rotate() {
  if (props.busy || !key.value.trim()) return
  emit('request', {op:'rotate', id:props.connection.id, key:key.value.trim()}, '已更换本机密钥，请重新验证')
  key.value = ''
}
function probe(mode: 'answer' | 'tools' | 'discover') {
  emit('request', {op:'probe', id:props.connection.id, mode},
    mode === 'discover' ? '已刷新模型列表，请选择或手动填写模型 ID' : '验证通过')
}
</script>

<template>
  <article class="account">
    <button type="button" class="account-header" :disabled="busy && !testing" :aria-expanded="expanded"
      :aria-controls="'details-' + connection.id" @click="emit('toggle')">
      <span class="arrow" aria-hidden="true" v-html="createIcon('chevronRight', 14)" />
      <strong>{{ service.name }}</strong>
      <span class="description">{{ connection.model || '尚未选择模型' }}{{ connection.name === service.name ? '' : ' · ' + connection.name }}</span>
      <span class="status">{{ status }}{{ connection.temporary ? ' · 临时' : '' }}</span>
    </button>
    <div v-show="expanded" class="details" :id="'details-' + connection.id">
      <div v-if="connection.enabled">
        <label>模型 ID
          <input v-model="model" :list="'models-' + connection.id" placeholder="选择或输入模型 ID" maxlength="128" />
        </label>
        <datalist :id="'models-' + connection.id">
          <option v-for="id in connection.check?.models" :key="id" :value="id" />
        </datalist>
        <div class="row">
          <button v-if="changed" :disabled="busy || !model.trim()"
            @click="emit('request',{op:'model', id:connection.id, model:model.trim()},'已更换模型，请重新验证')">保存模型</button>
          <button v-if="connection.provider !== 'kimiCode'" :disabled="busy" @click="probe('discover')">验证并获取模型</button>
          <button :disabled="busy || changed || !connection.model" @click="probe('answer')">测试流式回答</button>
          <button :disabled="busy || changed || !connection.model" @click="probe('tools')">测试工具往返</button>
          <button v-if="testing" @click="emit('cancel')">取消测试</button>
        </div>
        <p>测试只发送固定示例，可能产生 API 费用。工具测试使用临时验证码，不读取图表或文件。</p>
        <div class="row results">
          <span v-for="(title,k) in {authenticated:'认证',answer:'流式回答',tools:'工具往返'}" :key="k">{{ title }} · {{ connection.check?.[k] ? '已通过' : '未验证' }}</span>
        </div>
        <p v-if="connection.check">最近检测于 {{ new Date(connection.check.at).toLocaleString() }}</p>
      </div>
      <p v-if="notice" role="status">{{ notice }}</p>
      <form @submit.prevent="rotate">
        <label>更换密钥<input v-model="key" type="password" autocomplete="off" required maxlength="1024" placeholder="输入新的 API Key" /></label>
        <p>{{ service.hint }} <a :href="service.console" target="_blank" rel="noopener noreferrer">前往官网获取密钥 ↗</a></p>
        <p>{{ service.region }} · {{ service.url }}</p>
        <p>{{ secure ? '使用系统安全存储加密保存。' : '安全存储不可用，新密钥仅在本次会话有效。' }}</p>
        <div class="row">
          <button :disabled="busy || !key.trim()">更新密钥</button>
          <button type="button" :disabled="busy" @click="emit('request',{op:'enable',id:connection.id,enabled:!connection.enabled})">{{ connection.enabled ? '停用连接' : '启用连接' }}</button>
          <button type="button" :disabled="busy" @click="removing = !removing">{{ removing ? '保留连接' : '移除连接' }}</button>
          <button v-if="removing" type="button" :disabled="busy" @click="emit('request',{op:'remove',id:connection.id},'已从本机移除。如需撤销密钥，请前往供应商控制台。')">确认从本机移除</button>
        </div>
      </form>
    </div>
  </article>
</template>

<style scoped src="./modelSettings.css"></style>
<style scoped>
.account { border: 1px solid var(--border-soft); border-radius: 7px; container-type: inline-size }
.account-header { display: grid; grid-template-columns: 14px auto 1fr auto; gap: 10px; align-items: center;
  padding: 12px; width: 100%; text-align: left; border: none; overflow-wrap: anywhere }
.account-header:hover { background: var(--bg-active, var(--bg-elevated)) }
.account-header[aria-expanded=true] { border-radius: 6px 6px 0 0 }
.arrow { display: flex; justify-content: center }
[aria-expanded=true] .arrow { transform: rotate(90deg) }
.description { color: var(--text-muted); font-size: 12px }
.status { font-size: 12px }
.details { padding: 4px 14px 14px; border-top: 1px solid var(--border-soft) }
.results { gap: 16px }
.results + p { font-size: 12px }
.details > div ~ form { margin-top: 14px; border-top: 1px solid var(--border-soft) }
@container (max-width: 415px) {
  .account-header { grid-template-columns: 14px 1fr auto; row-gap: 3px }
  .description { grid-row: 2; grid-column: 2 / -1 }
}
</style>

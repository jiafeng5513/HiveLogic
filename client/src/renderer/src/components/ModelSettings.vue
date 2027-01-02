<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { services, roles, messages, supportsRole, type State, type Action, type Connection } from '../../../shared/agent/providers'
import ModelConnectionItem from './ModelConnectionItem.vue'

const state = ref<State>({ secure:false, connections:[], defaults:{} })
const provider = ref<Connection['provider']>('deepseek')
const service = computed(() => services[provider.value])
const name = ref(''), key = ref(''), model = ref('')
const expanded = ref(''), adding = ref(false)
const notice = ref(''), noticeOwner = ref(''), busy = ref(false), testing = ref('')

function toggle(id: string) {
  if (testing.value && id !== testing.value) return
  expanded.value = expanded.value === id ? '' : id
  adding.value = false
  key.value = ''
}
function toggleAdd() {
  expanded.value = ''
  adding.value = !adding.value
  notice.value = name.value = key.value = ''
  model.value = provider.value === 'kimiCode' ? 'k3.2-flash' : ''
}
watch(provider, () => {
  key.value = name.value = notice.value = ''
  model.value = provider.value === 'kimiCode' ? 'k3.2-flash' : ''
}, {flush:'sync'})

async function run(action: Action, success = '') {
  if (busy.value) return
  busy.value = true
  notice.value = ''
  noticeOwner.value = 'id' in action && action.op !== 'default' ? action.id : ''
  if (action.op === 'probe') testing.value = action.id
  try {
    const reply = await window.api.models(action)
    state.value = reply
    if (!reply.error) {
      if (action.op === 'add') {
        adding.value = false
        expanded.value = noticeOwner.value = reply.connections.at(-1)?.id ?? ''
      }
      if (action.op === 'remove') expanded.value = noticeOwner.value = ''
      if ((action.op === 'list' || action.op === 'remove') && !reply.connections.length) adding.value = true
    }
    notice.value = reply.error ? messages[reply.error] : success
  } catch { notice.value = '无法访问连接设置，请重新打开设置页' }
  finally { busy.value = false; testing.value = '' }
}
function submit() {
  if (busy.value || !key.value.trim()) return
  void run({op:'add',provider:provider.value,key:key.value.trim(),model:model.value.trim(),name:name.value}, '已添加连接，请验证')
  key.value = ''
}
function cancel() {
  if (testing.value) void window.api.models({op:'cancel',id:testing.value}).catch(() => {})
}
onMounted(() => run({op:'list'}))
const unsubscribe = window.api.onModelProbe(reply => {
  if (testing.value) return // The initiating form handles its own reply and notice.
  state.value = reply
  notice.value = ''
})
onUnmounted(() => {
  unsubscribe()
  cancel()
})
</script>

<template>
  <div class="providers">
    <div class="summary">
      <h2>已保存的连接（{{ state.connections.length }}）</h2>
      <button v-if="state.connections.length" :disabled="busy" :aria-expanded="adding" @click="toggleAdd">{{ adding ? '取消添加' : '＋ 添加供应商' }}</button>
    </div>
    <form v-if="adding" class="add" @submit.prevent="submit">
      <label>供应商<select v-model="provider" :disabled="busy">
        <option v-for="(info,id) in services" :key="id" :value="id">{{ info.name }}</option>
      </select></label>
      <label>备注（选填）<input v-model="name" maxlength="48" placeholder="多个账号时用于区分，通常留空" /></label>
      <p>{{ service.hint }} <a :href="service.console" target="_blank" rel="noopener noreferrer">前往官网获取密钥 ↗</a></p>
      <p>{{ service.region }} · {{ service.url }}</p>
      <label>模型 ID<input v-model="model" placeholder="可稍后获取模型列表" maxlength="128" /></label>
      <label>API Key<input v-model="key" type="password" autocomplete="off" required maxlength="1024" placeholder="输入该平台的 API Key" /></label>
      <p>{{ state.secure ? '使用系统安全存储加密保存。' : '安全存储不可用，新密钥仅在本次会话有效。' }}</p>
      <button :disabled="busy || !key.trim()">保存连接</button>
    </form>
    <p v-if="notice && !noticeOwner" role="status">{{ notice }}</p>
    <div class="accounts">
      <ModelConnectionItem v-for="c in state.connections" :key="c.id"
        :connection="c" :expanded="expanded === c.id" :secure="state.secure"
        :busy="busy" :testing="testing === c.id" :notice="noticeOwner === c.id ? notice : ''"
        @toggle="toggle(c.id)" @request="run" @cancel="cancel" />
    </div>
    <p>保存密钥后需验证模型。此处的连接与外部 MCP 授权相互独立。</p>
    <h2>默认模型</h2>
    <p>只列出通过相应测试的连接。切换模型、更新密钥或停用后需重新指定默认项。</p>
    <label v-for="(title,r) in roles" :key="r">{{ title }}
      <select :value="state.defaults[r] ?? ''" :disabled="busy" @change="run({op:'default',role:r,id:($event.target as HTMLSelectElement).value || null})">
        <option value="">未指定</option>
        <option v-for="c in state.connections.filter(x => supportsRole(x.provider,r) && x.enabled && x.check?.answer && (r !== 'tools' || x.check.tools))" :key="c.id" :value="c.id">{{ c.name }} · {{ c.model }}</option>
      </select>
    </label>
  </div>
</template>

<style scoped src="./modelSettings.css"></style>
<style scoped>
.providers { max-width: 680px; color: var(--text-strong); font-size: 13px; line-height: 1.6 }
.summary { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px }
.summary h2 { margin: 0 }
.add { padding: 4px 14px 14px; margin-top: 12px; border: 1px solid var(--border-soft); border-radius: 7px }
.accounts { display: grid; gap: 8px; margin: 12px 0 }
.providers > h2 { margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--border-soft) }
</style>

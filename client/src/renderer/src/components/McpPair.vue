<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { tools } from '../../../shared/application/contract'
import type { PairState } from '../../../shared/application/bridge'
import { openApplication } from '../application/workbench'
import { workspaceStore } from '../stores/workspace'

const bridge = window.api.bridge
const panel = ref<HTMLDialogElement>()
const state = ref<PairState | null>(null)
const error = ref('')
let session: ReturnType<typeof openApplication> | undefined
const starting = ref(false)
const stop = bridge.listen(next => {
  if (!next || next.profile !== state.value?.profile) {
    session?.close()
    session = undefined
    if (next && !starting.value) {
      void bridge.control('revoke', next.profile)
      return
    }
    if (next) session = openApplication(['read', 'locate', 'open', 'annotate', 'indicators'])
    starting.value = false
  }
  state.value = next
}, request => {
  const permission = tools[request.name].permission
  if (!session || state.value?.profile !== request.profile || Date.now() >= request.deadline ||
      (permission !== 'read' && !state.value[permission]))
    return { ok: false, error: { code: 'PERMISSION_DENIED', message: '配对已失效', retryable: false } }
  return session.call(request.name, request.args)
})
async function control(action: 'pair' | 'grant' | 'open' | 'annotate' | 'indicators' | 'revoke') {
  error.value = ''
  if (action === 'pair') starting.value = true
  if (action === 'revoke') {
    session?.close()
    session = undefined
  }
  if (!await bridge.control(action, state.value?.profile ?? '').catch(() => false)) {
    starting.value = false
    error.value = '操作未完成，请检查配对状态后重试。'
  }
}
function reset() {
  starting.value = false
  session?.close()
  session = undefined
  if (state.value) void control('revoke')
  state.value = null
}
watch(() => workspaceStore.state.current, reset, { flush: 'sync' })
onUnmounted(() => { reset(); stop() })
</script>

<template>
  <button class="entry" data-mcp="open" @click="panel?.showModal()">MCP · {{ !state ? '关闭' : state.open || state.annotate || state.locate ? '可操作' : state.connected ? '只读' : '等待配对' }}</button>
  <Teleport to="body">
    <dialog ref="panel" aria-label="HiveLogic 本机配对">
      <h3>HiveLogic · 本机 MCP 配对</h3>
      <p>工作区 {{ workspaceStore.state.current?.path.split('/').pop() }} · 当前窗口所有已加载图格和行情</p>
      <p>同一系统账户的其他进程也可能读取配对文件。请仅在可信设备上开启。配对不验证对方是否为 Codex。</p>
      <template v-if="state">
        <p>{{ state.connected ? '已连接' : '等待连接' }} · {{ state.open || state.annotate || state.locate ? '已授权操作' : '只读' }} · {{ new Date(state.expires).toLocaleTimeString() }} 到期</p>
        <code>--profile {{ state.profile }}</code>
        <pre>{{ state.recent.join('\n') }}</pre>
        <button data-mcp="grant" :disabled="state.locate" @click="control('grant')">允许一次定位</button>
        <button data-mcp="open-chart" :disabled="state.open" @click="control('open')">允许开图一次（联网并自动运行已启用脚本）</button>
        <button data-mcp="annotate" :disabled="state.annotate" @click="control('annotate')">允许本次会话标注</button>
        <button data-mcp="indicators" :disabled="state.indicators" @click="control('indicators')">允许读取指标参数与数值</button>
        <p>灰色按钮表示已授权。断开时清除任务标注，保留新开的标签。</p>
        <button data-mcp="revoke" @click="control('revoke')">撤销并断开</button>
      </template>
      <button v-else :disabled="starting" data-mcp="pair" @click="control('pair')">开启只读配对 · 5 分钟</button>
      <button data-mcp="hide" @click="panel?.close()">收起</button>
      <p v-if="error" role="alert">{{ error }}</p>
    </dialog>
  </Teleport>
</template>

<style scoped>
.entry { background: transparent; color: inherit; border: none; font: inherit; cursor: pointer; white-space: nowrap }
dialog { margin: auto; width: min(440px, 88vw); padding: 22px; border-radius: 10px; border: 1px solid #627089; background: #192231; color: #e3eaf6; font: 14px/1.6 system-ui }
dialog::backdrop { background: #10142188 }
p, h3 { margin: 0 0 12px }
code, pre { user-select: text; font-size: 12px; color: #afcef7; overflow: auto; max-height: 140px }
dialog button { padding: 6px 10px; margin: 4px; background: #314969; color: inherit; border: none; border-radius: 5px; cursor: pointer }
dialog button:disabled { opacity: .5 }
</style>

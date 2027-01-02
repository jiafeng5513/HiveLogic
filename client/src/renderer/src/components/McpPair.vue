<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { reports } from '../application/reports'
import { currentDocument } from '../application/documents'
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
const selected = ref<string[]>([])
const file = ref('')
const hasSelection = ref(false)
function show() {
  const doc = currentDocument()
  file.value = doc?.relative ?? ''
  hasSelection.value = !!doc?.selected
  panel.value?.showModal()
}
const stop = bridge.listen(next => {
  if (!next && starting.value) error.value = '无法建立本机配对，请检查本机通道和用户目录权限后重试。'
  if (!next || next.profile !== state.value?.profile) {
    session?.close()
    session = undefined
    if (next && !starting.value) {
      void bridge.control('revoke', next.profile)
      return
    }
    selected.value = []
    if (next) session = openApplication(['read', 'locate', 'open', 'annotate', 'indicators',
      'reports', 'disk', 'draft', 'diagnostics', 'write', 'execute'])
    starting.value = false
  }
  state.value = next
}, request => {
  const permission = tools[request.name].permission
  if (!session || state.value?.profile !== request.profile || Date.now() >= request.deadline ||
      (permission !== 'read' && !state.value[permission]))
    return { ok: false, error: { code: 'PERMISSION_DENIED', message: '配对已失效', retryable: false } }
  return session.dispatch(request)
})
async function control(action: Parameters<typeof bridge.control>[0] | 'selection') {
  error.value = ''
  if (action === 'reports') session?.reports.share(selected.value)
  if (action === 'disk' || action === 'draft' || action === 'selection' || action === 'diagnostics') {
    if (!state.value || !session || currentDocument()?.relative !== file.value) return
    const owner = session
    try {
      await owner.documents.attach(state.value.profile, action)
      if (owner !== session) return
    } catch {
      error.value = '文件、选区或版本不可用，请核对文件后重新配对。'
      return
    }
    if (action === 'selection') action = 'draft'
  }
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
  <button class="entry" data-mcp="open" @click="show">MCP · {{ !state ? '关闭' : state.write || state.execute || state.open || state.annotate || state.locate ? '可操作' : state.connected ? '只读' : '等待配对' }}</button>
  <Teleport to="body">
    <dialog ref="panel" aria-label="HiveLogic 本机配对">
      <h3>HiveLogic · 本机 MCP 配对</h3>
      <p>工作区 {{ workspaceStore.state.current?.path.split(/[\\/]/).pop() }} · 当前窗口所有已加载图格和行情</p>
      <p>同一系统账户的其他进程也可能读取配对文件。请仅在可信设备上开启。配对不验证对方是否为 Codex。</p>
      <template v-if="state">
        <p>{{ state.connected ? '已连接' : '等待连接' }} · {{ state.write || state.execute || state.open || state.annotate || state.locate ? '已授权操作' : '只读' }} · {{ new Date(state.expires).toLocaleTimeString() }} 到期</p>
        <code>--profile {{ state.profile }}</code>
        <pre>{{ state.recent.join('\n') }}</pre>
        <button data-mcp="grant" :disabled="state.locate" @click="control('grant')">允许一次定位</button>
        <button data-mcp="open-chart" :disabled="state.open" @click="control('open')">允许开图一次（联网并自动运行已启用脚本）</button>
        <button data-mcp="annotate" :disabled="state.annotate" @click="control('annotate')">允许本次会话标注</button>
        <button data-mcp="indicators" :disabled="state.indicators" @click="control('indicators')">允许读取指标参数与数值</button>
        <fieldset v-if="reports.size">
          <legend>仅共享勾选的报告</legend>
          <label v-for="[id, entry] of reports" :key="id">
            <input v-model="selected" data-mcp="report" type="checkbox" :value="id" :disabled="state.reports" />
            {{ entry.report.strategy }} · {{ entry.request.symbol }} · {{ entry.report.decisionCount }} 根决策
            {{ entry.pinned() ? ' · 已固定' : '' }} · {{ entry.ref.slice(0, 6) }}
          </label>
          <button data-mcp="reports" :disabled="state.reports || !selected.length" @click="control('reports')">共享所选报告</button>
        </fieldset>
        <fieldset v-if="file">
          <legend>共享当前文档快照 · {{ file }}</legend>
          <p>会发送给配对客户端。草稿与仅选区二选一，诊断包含该文件关联的日志。请先检查敏感内容。</p>
          <button data-mcp="disk" :disabled="state.disk" @click="control('disk')">磁盘文件</button>
          <button data-mcp="draft" :disabled="state.draft" @click="control('draft')">完整草稿</button>
          <button v-if="hasSelection" data-mcp="selection" :disabled="state.draft" @click="control('selection')">仅选区</button>
          <button data-mcp="diagnostics" :disabled="state.diagnostics" @click="control('diagnostics')">诊断与日志</button>
        </fieldset>
        <fieldset>
          <legend>临时副本实验 · 仅限本次配对</legend>
          <p>共享指标磁盘文件后可预览。允许写入后可多次修改、恢复临时副本，不覆盖原文件和草稿。</p>
          <button data-mcp="write" :disabled="!state.disk || state.write" @click="control('write')">{{ state.write ? '已允许副本写入' : '允许写入临时副本' }}</button>
          <p>使用本机 Python 权限执行预审的 Demo SMA 与固定突破策略。进程未沙箱化。最多 16 次，每次 300 根、15 秒。断开将停止作业并清除副本和结果。</p>
          <button data-mcp="execute" :disabled="state.execute" @click="control('execute')">{{ state.execute ? '已允许固定脚本运行' : '允许本机运行两份预审脚本' }}</button>
        </fieldset>
        <p>断开时清除任务标注，保留新开的标签。已发送的内容无法撤回。</p>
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
dialog { max-height: 88vh; overflow-y: auto; margin: auto; width: min(440px, 88vw); padding: 22px; border-radius: 10px; border: 1px solid #627089; background: #192231; color: #e3eaf6; font: 14px/1.6 system-ui }
fieldset { margin: 10px 0; padding: 8px; border: 1px solid #47576b; border-radius: 6px; overflow-wrap: anywhere }
label { display: block }
dialog::backdrop { background: #10142188 }
p, h3 { margin: 0 0 12px }
code, pre { user-select: text; font-size: 12px; color: #afcef7; overflow: auto; max-height: 140px }
dialog button { padding: 6px 10px; margin: 4px; background: #314969; color: inherit; border: none; border-radius: 5px; cursor: pointer }
dialog button:disabled { opacity: .5 }
</style>

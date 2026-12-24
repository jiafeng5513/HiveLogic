<script setup lang="ts">
import { computed } from 'vue'
import { activeConfig as config, activeSource, requestStudy } from '../stores/study'
import { workspaceStore } from '../stores/workspace'

const source = computed(activeSource)
const fields = computed(() => Object.entries(config.value?.schema?.fields ?? {}))
const sections = computed(() => {
  const list: { key: string; title?: string; items: typeof fields.value }[] = []
  for (const entry of fields.value) {
    const [name, field] = entry
    const key = field.group ?? name
    if (field.group && list.at(-1)?.key === key) list.at(-1)!.items.push(entry)
    else list.push({ key, title: field.groupLabel, items: [entry] })
  }
  return list
})
function choose(event: Event) {
  const name = (event.target as HTMLSelectElement).value
  if (name) requestStudy(name, true)
}
function reset() {
  if (config.value) config.value.draft.values = Object.fromEntries(fields.value.map(([key, field]) => [key, field.default]))
}
function change(key: string, event: Event) {
  const el = event.target as HTMLInputElement
  if (config.value) config.value.draft.values[key] = el.type === 'checkbox' ? el.checked
    : el.type === 'number' ? el.valueAsNumber : el.value
}
</script>

<template>
  <section class="study-config">
    <div class="groups">
      <details open>
        <summary>策略</summary>
        <p v-if="source">{{ source.exchange }} · {{ source.symbol }} · {{ source.timeframe }}</p>
        <p v-else>请先打开现货图表</p>
        <select aria-label="选择策略" :value="config?.strategy ?? ''" :disabled="!source" @change="choose">
          <option value="" disabled>选择策略…</option>
          <option v-for="file in workspaceStore.state.strategies" :key="file.path" :value="file.name">{{ file.name }}</option>
        </select>
        <p v-if="!config && source">选择策略以编辑草稿，已固定的报告会保留。</p>
      </details>
      <template v-if="config">
        <fieldset :disabled="config.busy">
          <details open>
            <summary>策略参数</summary>
            <component v-for="section in sections" :key="section.key" :is="section.title ? 'details' : 'div'" open>
              <summary v-if="section.title">{{ section.title }}</summary>
              <label v-for="[name, field] in section.items" :key="name">
                {{ field.label || name }}
                <input v-if="field.kind === 'bool'" type="checkbox" :checked="config.draft.values[name] === true"
                  @change="change(name, $event)" />
                <select v-else-if="field.kind === 'choice'" :value="config.draft.values[name]" @change="change(name, $event)">
                  <option v-for="option in field.options" :key="option.value" :value="option.value">{{ option.label }}</option>
                </select>
                <input v-else :type="field.kind === 'int' || field.kind === 'float' ? 'number' : 'text'" :value="config.draft.values[name]"
                  :min="field.min" :max="field.max" :step="field.kind === 'int' ? 1 : 'any'" @input="change(name, $event)" />
              </label>
            </component>
            <button v-if="fields.length" class="reset" @click="reset">重置策略参数</button>
            <p v-else>{{ config.schema ? '无可调参数' : '等待策略声明' }}</p>
          </details>
          <details open>
            <summary>行情与区间</summary>
            <select v-model="config.draft.local" aria-label="行情来源">
              <option :value="false">图表行情</option>
              <option :value="true" :disabled="source?.exchange !== 'okx'">本地历史 · OKX</option>
            </select>
            <template v-if="config.draft.local">
              <label>统计根数<input v-model.number="config.draft.count" type="number" min="1" max="1000" /></label>
              <label>向前偏移（根）<input v-model.number="config.draft.offset" type="number" min="0" /></label>
            </template>
            <p v-else>最近最多 300 根已收盘 K 线</p>
          </details>
          <details open>
            <summary>账户与默认仓位</summary>
            <label>初始资金<input v-model.number="config.draft.initialCash" aria-label="初始资金" type="number" min="0" step="any" /></label>
            <select v-model="config.draft.mode" aria-label="默认仓位">
              <option value="full">全仓</option>
              <option value="amount">固定金额</option>
              <option value="percent">可用资金比例</option>
            </select>
            <label v-if="config.draft.mode === 'amount'">含费金额<input v-model.number="config.draft.amount" aria-label="固定金额" type="number" min="0" step="any" /></label>
            <label v-if="config.draft.mode === 'percent'">资金比例 %<input v-model.number="config.draft.percent" aria-label="资金比例" type="number" min="0" max="100" step="any" /></label>
            <p>预算含买入费用，策略指定优先。</p>
          </details>
          <details>
            <summary>交易成本</summary>
            <label>单边费率 %<input v-model.number="config.draft.feePercent" aria-label="单边费率" type="number" min="0" step="any" /></label>
            <label>单边滑点 %<input v-model.number="config.draft.slipPercent" aria-label="单边滑点" type="number" min="0" step="any" /></label>
          </details>
          <details>
            <summary>撮合规则</summary>
            <p>现货只做多，不加仓。收盘决策，下一根开盘成交。余额不足拒绝，卖出全部平仓。</p>
          </details>
          <details>
            <summary>高级设置</summary>
            <p><template v-if="config.schema && Number.isInteger(config.warmup)">策略预热 {{ config.warmup }} 根。</template>期末持仓按收盘估值，不强制平仓。回测超时 30 秒。</p>
          </details>
        </fieldset>
        <p v-if="config.error" class="error">{{ config.error }}</p>
      </template>
    </div>
    <footer v-if="config">
      <div role="status">
        {{ config.status }}
        <template v-if="config.busy && config.progress">{{ config.progress.done }}/{{ config.progress.total }}</template>
        <template v-if="config.previous"> · 保留上次报告</template>
      </div>
      <template v-if="config.busy">
        <progress v-if="config.progress" :value="config.progress.done" :max="config.progress.total" />
        <button class="cancel" @click="config.cancel()">取消回测</button>
      </template>
      <button v-else class="run" @click="config.run()">运行回测</button>
    </footer>
  </section>
</template>

<style scoped>
.study-config { display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: auto; font-size: 12px }
.groups { flex: 1; min-height: 45px; overflow: auto; scrollbar-gutter: stable }
fieldset { border: 0; padding: 0; margin: 0; min-width: 0 }
details { border-bottom: 1px solid var(--border-soft); padding: 0 10px 8px }
details:not([open]) { padding-bottom: 0 }
summary { cursor: pointer; padding: 8px 0; font-weight: 600; color: var(--text-strong) }
label { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px; align-items: center; padding: 4px 0; overflow-wrap: anywhere }
select, input, button { background: var(--bg-active); padding: 4px 6px; border: 1px solid var(--border); border-radius: 4px; color: inherit; font: inherit }
input:not([type=checkbox]) { width: 76px; max-width: 100% }
select, progress, footer button { width: 100%; margin-top: 4px }
p, footer div { color: var(--text-muted); line-height: 1.5; margin: 3px 0; overflow-wrap: anywhere }
.error { color: var(--danger); padding: 0 10px; user-select: text }
.reset { color: var(--accent); background: transparent; border: 0; padding-left: 0 }
footer { padding: 6px 10px 10px; border-top: 1px solid var(--border) }
.run { background: #1266bb; color: white; padding: 6px }
button:hover { filter: brightness(1.18) }
</style>

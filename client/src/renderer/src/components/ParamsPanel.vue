<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { IndicatorInputSpec } from '@tradecanvas/chart'
import { tabsStore } from '../stores/tabs'
import { chartHosts } from '../stores/chartHosts'
import { layoutStore } from '../stores/layout'
import { getLivePythonPlugins, schedulePythonRecalculate } from '../python/orchestrator'

withDefaults(
  defineProps<{
    /** When true, omit outer chrome (hosted inside left dock). */
    embedded?: boolean
  }>(),
  { embedded: false }
)

type ParamKind = 'number' | 'boolean' | 'choice' | 'text' | 'color'

type ParamRow = {
  instanceId: string
  scriptId: string
  title: string
  key: string
  label: string
  kind: ParamKind
  value: number | string | boolean
  min?: number
  max?: number
  step?: number
  options?: Array<{ value: string | number; label: string }>
}

const refreshTick = ref(0)

function inputKind(spec: IndicatorInputSpec | undefined, raw: unknown): ParamKind {
  const kind = spec?.kind
  if (kind === 'boolean') return 'boolean'
  if (kind === 'choice') return 'choice'
  if (kind === 'color') return 'color'
  if (kind === 'text' || kind === 'source') return 'text'
  if (kind === 'int' || kind === 'number') return 'number'
  if (typeof raw === 'boolean') return 'boolean'
  if (typeof raw === 'number') return 'number'
  return 'text'
}

function coerceDisplayValue(
  kind: ParamKind,
  raw: unknown,
  fallback: unknown
): number | string | boolean | null {
  const src = raw !== undefined ? raw : fallback
  if (kind === 'boolean') {
    if (typeof src === 'boolean') return src
    if (src === 1 || src === '1' || src === 'true') return true
    if (src === 0 || src === '0' || src === 'false') return false
    return Boolean(src)
  }
  if (kind === 'number') {
    const n = typeof src === 'number' ? src : Number(src)
    return Number.isFinite(n) ? n : null
  }
  if (src == null) return ''
  return String(src)
}

function optionList(spec: IndicatorInputSpec | undefined): ParamRow['options'] {
  const raw = spec?.options
  if (!Array.isArray(raw) || !raw.length) return undefined
  return raw.map((item) => {
    if (item && typeof item === 'object' && 'value' in item) {
      const row = item as { value: string | number; label?: string }
      return { value: row.value, label: row.label ?? String(row.value) }
    }
    return { value: item as string | number, label: String(item) }
  })
}

const rows = computed(() => {
  refreshTick.value
  const out: ParamRow[] = []
  const tabId = tabsStore.state.activeTabId
  if (!tabId) return out
  const host = chartHosts.get(tabId)
  const chart = host?.getActiveChart?.() ?? host?.getActiveWidget?.()?.getChart?.() ?? null
  if (!chart) return out
  const plugins = getLivePythonPlugins(chart)
  if (!plugins?.size) return out

  for (const [scriptId, plugin] of plugins) {
    const inputs = plugin.descriptor.inputs ?? {}
    let instanceId: string | null = null
    try {
      const active = (
        chart as unknown as {
          indicatorEngine?: { getActiveIndicators?: () => Array<{ id: string; instanceId: string }> }
        }
      ).indicatorEngine?.getActiveIndicators?.()
      instanceId = active?.find((item) => item.id === scriptId)?.instanceId ?? null
    } catch {
      instanceId = null
    }
    if (!instanceId) continue

    let params: Record<string, unknown> = {}
    try {
      params = (chart.getIndicatorConfig(instanceId)?.params as Record<string, unknown>) ?? {}
    } catch {
      params = {}
    }

    const title = plugin.descriptor.shortName || plugin.descriptor.name || scriptId
    for (const [key, spec] of Object.entries(inputs)) {
      if (key === '_rev') continue
      const typed = spec as IndicatorInputSpec
      const fallback = plugin.descriptor.defaultConfig?.[key]
      const raw = params[key] ?? fallback
      const kind = inputKind(typed, raw ?? fallback)
      const value = coerceDisplayValue(kind, raw, fallback)
      if (value == null && kind === 'number') continue
      const label = typeof typed.label === 'string' ? typed.label : key
      out.push({
        instanceId,
        scriptId,
        title,
        key,
        label,
        kind,
        value: value as number | string | boolean,
        min: typeof typed.min === 'number' ? typed.min : undefined,
        max: typeof typed.max === 'number' ? typed.max : undefined,
        step: typeof typed.step === 'number' ? typed.step : kind === 'number' ? 1 : undefined,
        options: optionList(typed)
      })
    }
  }
  return out
})

const groups = computed(() => {
  const map = new Map<string, ParamRow[]>()
  for (const row of rows.value) {
    const list = map.get(row.instanceId) ?? []
    list.push(row)
    map.set(row.instanceId, list)
  }
  return Array.from(map.entries()).map(([instanceId, items]) => ({
    instanceId,
    title: items[0]?.title ?? instanceId,
    scriptId: items[0]?.scriptId ?? '',
    items
  }))
})

watch(
  () => [tabsStore.state.activeTabId, layoutStore.state.logs.length] as const,
  () => {
    refreshTick.value += 1
  }
)

let poll = 0
watch(
  () => tabsStore.state.activeTabId,
  () => {
    window.clearInterval(poll)
    poll = window.setInterval(() => {
      refreshTick.value += 1
    }, 1500)
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  window.clearInterval(poll)
})

function writeParam(row: ParamRow, next: number | string | boolean): void {
  const tabId = tabsStore.state.activeTabId
  if (!tabId) return
  const chart =
    chartHosts.get(tabId)?.getActiveChart?.() ??
    chartHosts.get(tabId)?.getActiveWidget?.()?.getChart?.() ??
    null
  if (!chart) return
  try {
    const prev =
      (chart.getIndicatorConfig(row.instanceId)?.params as Record<string, unknown>) ?? {}
    chart.updateIndicator(row.instanceId, { ...prev, [row.key]: next } as never)
    layoutStore.appendLog(`[python] 参数 ${row.key}=${String(next)} #${row.instanceId}`)
    schedulePythonRecalculate('params-change', 120)
    refreshTick.value += 1
  } catch (error) {
    layoutStore.appendLog(`[python] 参数更新失败: ${String(error)}`)
  }
}

function onNumberChange(row: ParamRow, event: Event): void {
  const next = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(next)) return
  writeParam(row, next)
}

function onBoolChange(row: ParamRow, event: Event): void {
  writeParam(row, (event.target as HTMLInputElement).checked)
}

function onTextChange(row: ParamRow, event: Event): void {
  writeParam(row, (event.target as HTMLInputElement).value)
}

function onChoiceChange(row: ParamRow, event: Event): void {
  const raw = (event.target as HTMLSelectElement).value
  const opt = row.options?.find((o) => String(o.value) === raw)
  writeParam(row, opt ? opt.value : raw)
}
</script>

<template>
  <aside class="panel right" :class="{ embedded }">
    <div v-if="!embedded" class="panel-header">指标参数</div>
    <div class="body">
      <div v-if="!groups.length" class="muted empty">
        尚未挂上 Python 指标（选中左侧脚本并等待上图）
      </div>
      <div v-for="group in groups" :key="group.instanceId" class="card">
        <div class="card-title">
          <strong>{{ group.title }}</strong>
          <span class="muted id">#{{ group.instanceId }}</span>
        </div>
        <label v-for="row in group.items" :key="`${row.instanceId}-${row.key}`" class="param">
          <span>{{ row.label }}</span>
          <input
            v-if="row.kind === 'boolean'"
            type="checkbox"
            :checked="Boolean(row.value)"
            @change="onBoolChange(row, $event)"
          />
          <select
            v-else-if="row.kind === 'choice'"
            :value="String(row.value)"
            @change="onChoiceChange(row, $event)"
          >
            <option v-for="opt in row.options ?? []" :key="String(opt.value)" :value="String(opt.value)">
              {{ opt.label }}
            </option>
          </select>
          <input
            v-else-if="row.kind === 'color'"
            type="color"
            :value="typeof row.value === 'string' && row.value.startsWith('#') ? row.value.slice(0, 7) : '#888888'"
            @change="onTextChange(row, $event)"
          />
          <input
            v-else-if="row.kind === 'text'"
            type="text"
            :value="String(row.value ?? '')"
            @change="onTextChange(row, $event)"
          />
          <input
            v-else
            type="number"
            :value="row.value"
            :min="row.min"
            :max="row.max"
            :step="row.step"
            @change="onNumberChange(row, $event)"
          />
        </label>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.right {
  height: 100%;
  border: none;
  border-left: 1px solid var(--border-soft);
}

.right.embedded {
  border-left: none;
}

.body {
  padding: 10px;
  overflow: auto;
  height: calc(100% - 32px);
}

.embedded .body {
  height: 100%;
}

.empty {
  padding: 8px 0;
}

.card {
  padding: 10px;
  margin-bottom: 10px;
  border: 1px solid var(--border-soft);
  border-radius: 6px;
  background: var(--bg-elevated);
}

.card-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  gap: 8px;
}

.id {
  font-size: 11px;
  font-family: var(--font-mono);
}

.param {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
  color: var(--text-muted);
}

.param input[type='number'],
.param input[type='text'],
.param select {
  width: 88px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-app);
  color: var(--text);
}

.param input[type='checkbox'] {
  width: 16px;
  height: 16px;
}

.param input[type='color'] {
  width: 42px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-app);
}

.param select {
  width: 110px;
}
</style>

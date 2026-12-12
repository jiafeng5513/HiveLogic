<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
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

type ParamRow = {
  instanceId: string
  scriptId: string
  title: string
  key: string
  label: string
  value: number
  min?: number
  max?: number
  step?: number
}

const refreshTick = ref(0)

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
        chart as {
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
      const raw = params[key] ?? plugin.descriptor.defaultConfig?.[key]
      const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : Number(raw)
      if (!Number.isFinite(value)) continue
      const label =
        typeof (spec as { label?: string }).label === 'string'
          ? (spec as { label: string }).label
          : key
      const min =
        typeof (spec as { min?: number }).min === 'number' ? (spec as { min: number }).min : undefined
      const max =
        typeof (spec as { max?: number }).max === 'number' ? (spec as { max: number }).max : undefined
      const step =
        typeof (spec as { step?: number }).step === 'number'
          ? (spec as { step: number }).step
          : 1
      out.push({ instanceId, scriptId, title, key, label, value, min, max, step })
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

// Refresh after Python paints (logs bump) and periodically while open.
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

function onParamChange(row: ParamRow, event: Event): void {
  const next = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(next)) return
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
    layoutStore.appendLog(`[python] 参数 ${row.key}=${next} #${row.instanceId}`)
    schedulePythonRecalculate('params-change', 120)
    refreshTick.value += 1
  } catch (error) {
    layoutStore.appendLog(`[python] 参数更新失败: ${String(error)}`)
  }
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
            type="number"
            :value="row.value"
            :min="row.min"
            :max="row.max"
            :step="row.step"
            @change="onParamChange(row, $event)"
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

.param input {
  width: 88px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-app);
  color: var(--text);
}
</style>

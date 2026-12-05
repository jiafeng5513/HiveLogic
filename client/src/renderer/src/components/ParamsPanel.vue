<script setup lang="ts">
import { chartStore } from '../stores/chart'

function onParamInput(index: number, key: string, event: Event): void {
  const value = Number((event.target as HTMLInputElement).value)
  if (Number.isFinite(value)) chartStore.updateIndicatorParam(index, key, value)
}
</script>

<template>
  <aside class="panel right">
    <div class="panel-header">指标参数</div>
    <div class="body">
      <div v-if="!chartStore.state.indicators.length" class="muted empty">尚未添加指标</div>
      <div v-for="(ind, index) in chartStore.state.indicators" :key="`${ind.id}-${index}`" class="card">
        <div class="card-title">
          <strong>{{ ind.id.toUpperCase() }}</strong>
          <button type="button" @click="chartStore.removeIndicator(index)">移除</button>
        </div>
        <label v-for="(value, key) in ind.params || {}" :key="String(key)" class="param">
          <span>{{ key }}</span>
          <input
            type="number"
            :value="value"
            @change="onParamInput(index, String(key), $event)"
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

.body {
  padding: 10px;
  overflow: auto;
  height: calc(100% - 32px);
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
}
</style>

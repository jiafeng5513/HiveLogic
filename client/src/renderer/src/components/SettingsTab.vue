<script setup lang="ts">
import { workspaceStore } from '../stores/workspace'
</script>

<template>
  <section class="settings">
    <header class="head">
      <h1>设置</h1>
      <p class="muted">占位页：后续在此配置外观、Python 解释器与快捷键等。</p>
    </header>

    <div class="grid">
      <article class="card">
        <h2>工作区</h2>
        <p class="muted">当前路径</p>
        <code>{{ workspaceStore.workspacePath.value || '—' }}</code>
      </article>
      <article class="card">
        <h2>外观</h2>
        <p class="muted">主题与强调色（即将提供）</p>
      </article>
      <article class="card">
        <h2>Python 运行时</h2>
        <p class="muted">自带解释器 / 外置解释器选择（即将提供）</p>
      </article>
      <article class="card">
        <h2>快捷键</h2>
        <p class="muted">全局与图表快捷键一览（即将提供）</p>
      </article>
    </div>
  </section>
</template>

<style scoped>
.settings {
  height: 100%;
  overflow: auto;
  padding: 24px 28px;
  background: var(--bg-app);
}

.head h1 {
  margin: 0 0 6px;
  font-size: 22px;
  color: var(--text-strong);
}

.head p {
  margin: 0 0 20px;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px;
}

.card {
  padding: 14px 16px;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--bg-panel);
}

.card h2 {
  margin: 0 0 8px;
  font-size: 14px;
  color: var(--text-strong);
}

.card p {
  margin: 0 0 8px;
}

code {
  display: block;
  padding: 8px 10px;
  border-radius: 4px;
  background: var(--bg-elevated);
  font-family: var(--font-mono);
  font-size: 12px;
  word-break: break-all;
}
</style>

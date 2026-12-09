<script setup lang="ts">
/**
 * L1 placeholder for a future Agent chat dock (Grok Build–style right slot).
 * No model wiring yet — keeps the slot real without promising behavior.
 */
</script>

<template>
  <aside class="panel agent">
    <div class="panel-header">Agent</div>
    <div class="body">
      <p class="title">对话区域（预留）</p>
      <p class="muted">
        此右槽将承载指标/策略助手：改脚本、解释参数、对照图上信号。当前里程碑只固定布局槽位，不接入模型。
      </p>
      <ul class="muted tips">
        <li>与「参数」共用右槽，顶部切换</li>
        <li>可用顶栏模式切到「Agent」一键展开本面板</li>
      </ul>
    </div>
  </aside>
</template>

<style scoped>
.agent {
  height: 100%;
  border: none;
  display: flex;
  flex-direction: column;
}

.body {
  padding: 14px 12px;
  overflow: auto;
  flex: 1;
  min-height: 0;
}

.title {
  margin: 0 0 8px;
  color: var(--text-strong);
  font-size: 13px;
}

.tips {
  margin: 14px 0 0;
  padding-left: 18px;
  line-height: 1.55;
  font-size: 12px;
}
</style>

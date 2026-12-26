<script setup lang="ts">
import { computed } from 'vue'
import DockTree from './dock/DockTree.vue'
import WindowControls from './WindowControls.vue'
import EditorExpandButton from './EditorExpandButton.vue'
import { editorExpanded } from './dock/placement'
import { changeEditorLayout } from '../composables/editorLayout'
import { picker } from '../stores/editorNavigation'
import PanelToggle from './PanelToggle.vue'
import { layoutStore } from '../stores/layout'
import { ideDockStore, topRightLeafId } from '../stores/ideDock'
import { useWindowChrome } from '../composables/useWindowChrome'

const { chrome } = useWindowChrome()
const showWindowControls = computed(() => !chrome.usesNativeControls)
const tree = computed(ideDockStore.rightTree)
const chromeHostLeafId = computed(() => (tree.value ? topRightLeafId(tree.value) : null))
</script>

<template>
  <aside class="ide-dock">
    <!-- Empty dock: keep a slim chrome so Windows still has window controls. -->
    <div
      v-if="editorExpanded || !tree"
      class="col-chrome"
      :class="{ 'flush-caps': showWindowControls }"
      :style="{ paddingRight: showWindowControls ? '0' : `${chrome.rightInset}px` }"
    >
      <div class="drag-fill" aria-hidden="true" />
      <div class="chrome-inner">
        <template v-if="editorExpanded">
          <strong :style="{ marginLeft: chrome.leftInset + 'px' }">编辑工作区</strong>
          <button @click="picker = 'files'">快速打开</button>
          <button @click="picker = 'text'">工作区搜索</button>
        </template>
        <div class="drag-rest" aria-hidden="true" />
        <button v-if="editorExpanded" @mousedown.prevent @click="changeEditorLayout(true)">重置当前布局</button>
        <EditorExpandButton />
        <PanelToggle v-if="!editorExpanded" side="right" :open="true" @click="layoutStore.toggleRight()" />
        <WindowControls v-if="showWindowControls" />
      </div>
    </div>

    <div class="ide-body">
      <DockTree v-if="tree" :node="tree" :chrome-host-leaf-id="editorExpanded ? null : chromeHostLeafId" />
      <div v-else class="empty muted">{{ editorExpanded ? '面板已关闭，可重置当前布局或快速打开文件。' : '右侧栏为空' }}</div>
    </div>
  </aside>
</template>

<style scoped>
.chrome-inner { font-size: 12px }
.chrome-inner strong { margin-right: 12px; white-space: nowrap }
.chrome-inner button { border: none; color: var(--text); background: transparent; padding: 5px 8px; cursor: pointer; font: inherit; -webkit-app-region: no-drag }
.chrome-inner button:hover { background: var(--bg-hover) }
.ide-dock {
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-panel);
}

.col-chrome {
  position: relative;
  height: var(--topbar-h);
  min-height: var(--topbar-h);
  flex-shrink: 0;
  border-bottom: 1px solid var(--border-soft);
  background: var(--bg-panel);
  user-select: none;
}

.drag-fill {
  position: absolute;
  inset: 0;
  -webkit-app-region: drag;
}

.chrome-inner {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 100%;
  min-width: 0;
  padding: 0 4px 0 6px;
}

.col-chrome.flush-caps .chrome-inner {
  padding-right: 0;
  gap: 2px;
}

.drag-rest {
  flex: 1 1 auto;
  min-width: 12px;
  -webkit-app-region: drag;
}

.ide-body {
  flex: 1;
  min-height: 0;
}

.empty {
  padding: 16px 12px;
  font-size: 12px;
}
</style>

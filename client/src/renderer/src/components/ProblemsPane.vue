<script setup lang="ts">
import { computed, watch, ref } from 'vue'
import { byFile, counts, problems, severityLabels, selectedProblem } from '../stores/problems'
import { checkLevel, languageStatus } from '../stores/language'
import { workspaceStore } from '../stores/workspace'
import { goToProblem } from '../composables/problemNavigation'
import { toWorkspaceRelative } from '../utils/workspacePaths'
import { checkLevels } from '../../../shared/language'
import { formatShortcut } from '../stores/shortcuts'

const panel = ref<HTMLElement>()
const files = computed(() => [...byFile.keys()].sort().map(path => ({
  path, title: toWorkspaceRelative(workspaceStore.workspacePath.value, path) || path,
  items: byFile.get(path)!
})))
watch(selectedProblem, () => {
  const row = panel.value?.querySelector('[aria-current="true"]')
  row?.closest('details')?.setAttribute('open', '')
  row?.scrollIntoView({ block: 'nearest' })
}, { flush: 'post' })
</script>
<template>
  <section ref="panel" class="problems">
    <header>
      <span v-for="n in 4" v-show="n <= 2 || counts[n]" :key="n" :class="'s'+n">{{ severityLabels[n] }} {{ counts[n] }}</span>
      <span>{{ checkLevels[checkLevel] }}</span><span>{{ formatShortcut('nextProblem') }} / {{ formatShortcut('prevProblem') }}</span>
    </header>
    <p v-if="languageStatus?.state === 'error'">{{ languageStatus.message }}</p>
    <p v-else-if="!problems.length">{{ languageStatus?.state === 'ready' ? '暂无静态检查问题' : '等待语言服务…' }}</p>
    <details v-for="file in files" :key="file.path" open>
      <summary>{{ file.title }} · {{ file.items.length }}</summary>
      <button v-for="(p, i) in file.items" :key="i" :aria-current="selectedProblem === p"
        :title="p.message" @click="goToProblem(p)">
        <span :class="'s'+p.severity">{{ severityLabels[p.severity] }}</span>
        <span>{{ p.message }} <small>{{ p.code }}</small></span>
        <span>{{ p.line }}:{{ p.column }}</span>
      </button>
    </details>
  </section>
</template>
<style scoped>
.problems { height:100%; overflow:auto; color:var(--text); font-size:12px }
header { display:flex; gap:12px; flex-wrap:wrap; padding:6px 10px; border-bottom:1px solid var(--border) }
summary,p { padding:6px 10px; overflow-wrap:anywhere }
summary { cursor:pointer; font-weight:600 }
button { display:grid; width:100%; grid-template-columns:auto minmax(0,1fr) auto; gap:8px;
  text-align:left; background:none; border:0; color:inherit; padding:5px 12px; cursor:pointer;
  font:inherit; overflow-wrap:anywhere }
button:hover, button[aria-current=true] { background:var(--bg-hover) }
small,button span:last-child { color:var(--text-muted) }
.s1 { color:#ff8585 }
.s2 { color:#ecc46a }
</style>

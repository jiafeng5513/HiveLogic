<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import {
  bindingsFor,
  conflictText,
  recordingShortcut,
  resetAllShortcuts,
  resetShortcut,
  setShortcutBindings,
  shortcutGroups,
  shortcutQuery,
  type ShortcutId
} from '../stores/shortcuts'
import { chordFromEvent, formatChord, isMac } from '../utils/shortcutChord'

const recordingSlot = ref(0)
const hint = ref('')

function startRecord(id: ShortcutId, slot = 0): void {
  recordingShortcut.value = id
  recordingSlot.value = slot
  hint.value = '按下新的快捷键，Esc 取消，Backspace 清除当前按键'
}

function stopRecord(): void {
  recordingShortcut.value = null
  hint.value = ''
}

function onRecordKey(event: KeyboardEvent): void {
  const id = recordingShortcut.value
  if (!id) return
  event.preventDefault()
  event.stopImmediatePropagation()
  if (event.key === 'Escape') {
    stopRecord()
    return
  }
  if (event.key === 'Backspace' || event.key === 'Delete') {
    const chords = bindingsFor(id).filter((_, index) => index !== recordingSlot.value)
    setShortcutBindings(id, chords)
    stopRecord()
    return
  }
  const next = chordFromEvent(event)
  if (!next) return
  const chords = bindingsFor(id).map((item) => ({ ...item }))
  if (!chords.length) chords.push(next)
  else chords[Math.min(recordingSlot.value, Math.max(chords.length - 1, 0))] = next
  setShortcutBindings(id, chords)
  stopRecord()
}

onMounted(() => window.addEventListener('keydown', onRecordKey, true))
onUnmounted(() => {
  window.removeEventListener('keydown', onRecordKey, true)
  stopRecord()
})
</script>

<template>
  <div class="shortcuts-pane">
    <p class="lead">
      点击快捷键后按下新组合即可修改。{{ isMac ? 'macOS 使用 ⌘ / ⌥ / ⌃' : 'Windows 使用 Ctrl / Alt' }}。
      有冲突的快捷键会显示提醒，修改后立即生效。
    </p>
    <div class="toolbar">
      <input
        v-model="shortcutQuery"
        type="search"
        placeholder="搜索命令或快捷键"
        aria-label="搜索快捷键"
      />
      <button type="button" class="text-btn" @click="resetAllShortcuts">全部恢复默认</button>
    </div>
    <p v-if="hint" class="record-hint" role="status">{{ hint }}</p>

    <section v-for="group in shortcutGroups" :key="group.group" class="group">
      <h2>{{ group.group }}</h2>
      <div
        v-for="row in group.rows"
        :key="row.id"
        class="row"
        :class="{ conflict: !!conflictText(row.id), recording: recordingShortcut === row.id }"
      >
        <div class="meta">
          <div class="title">{{ row.title }}</div>
          <p v-if="conflictText(row.id)" class="warn">{{ conflictText(row.id) }}</p>
        </div>
        <div class="keys">
          <button
            v-for="(item, index) in bindingsFor(row.id)"
            :key="row.id + '-' + index"
            type="button"
            class="chord"
            :aria-label="'修改' + row.title + '快捷键'"
            @click="startRecord(row.id, index)"
          >
            {{ recordingShortcut === row.id && recordingSlot === index ? '按下快捷键…' : formatChord(item) }}
          </button>
          <button
            v-if="!bindingsFor(row.id).length"
            type="button"
            class="chord"
            :aria-label="'设置' + row.title + '快捷键'"
            @click="startRecord(row.id, 0)"
          >
            {{ recordingShortcut === row.id ? '按下快捷键…' : '未设置' }}
          </button>
          <button type="button" class="text-btn" @click="resetShortcut(row.id)">重置</button>
        </div>
      </div>
    </section>
    <p v-if="!shortcutGroups.length" class="muted">没有匹配的快捷键。</p>
  </div>
</template>

<style scoped>
.shortcuts-pane { max-width: 760px; }
.lead { margin: 0 0 14px; font-size: 13px; line-height: 1.5; color: var(--text-muted); }
.toolbar { display: flex; gap: 8px; align-items: center; margin-bottom: 12px; }
.toolbar input {
  flex: 1;
  min-width: 0;
  font: inherit;
  padding: 7px 10px;
  border-radius: 6px;
  border: 1px solid var(--border-soft);
  background: var(--bg-elevated);
  color: var(--text-strong);
}
.record-hint { margin: 0 0 12px; color: var(--accent); font-size: 12px; }
.group { margin-top: 18px; }
.group h2 { margin: 0 0 6px; font-size: 14px; font-weight: 600; }
.row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: flex-start;
  padding: 10px 0;
  border-bottom: 1px solid var(--border-soft);
}
.row.conflict { background: rgba(204, 167, 0, 0.06); }
.title { font-size: 13px; color: var(--text-strong); }
.warn { margin: 4px 0 0; color: #cca700; font-size: 12px; line-height: 1.4; }
.keys { display: flex; gap: 8px; align-items: center; flex-shrink: 0; flex-wrap: wrap; justify-content: flex-end; }
.chord {
  min-width: 132px;
  padding: 5px 10px;
  border-radius: 5px;
  border: 1px solid var(--border-soft);
  background: var(--bg-elevated);
  color: var(--text-strong);
  font-family: var(--font-mono);
  font-size: 12px;
}
.row.recording .chord { border-color: var(--accent); }
.text-btn {
  border: none;
  background: transparent;
  color: #59a5f0;
  font-size: 12px;
  padding: 0;
}
.muted { color: var(--text-muted); font-size: 12px; }
</style>

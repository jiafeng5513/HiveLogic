<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { layoutStore, type LogLevel, type LogSource } from '../stores/layout'
import { workspaceStore } from '../stores/workspace'

const WRAP_KEY = 'hivelogic.logs.wordWrap'
const AUTO_SCROLL_KEY = 'hivelogic.logs.autoScroll'
const SOURCES_KEY = 'hivelogic.logs.sources'
const LEVEL_KEY = 'hivelogic.logs.minLevel'
const QUERY_KEY = 'hivelogic.logs.query'

const ALL_SOURCES: LogSource[] = ['app', 'python', 'main', 'system']
const LEVEL_ORDER: LogLevel[] = ['debug', 'info', 'warn', 'error']

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key)
    if (raw === '0' || raw === 'false') return false
    if (raw === '1' || raw === 'true') return true
  } catch {
    /* ignore */
  }
  return fallback
}

function writeBoolPref(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0')
  } catch {
    /* ignore */
  }
}

function readSourcesPref(): Set<LogSource> {
  try {
    const raw = localStorage.getItem(SOURCES_KEY)
    if (!raw) return new Set(ALL_SOURCES)
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return new Set(ALL_SOURCES)
    const next = parsed.filter((s): s is LogSource =>
      ALL_SOURCES.includes(s as LogSource)
    )
    return next.length ? new Set(next) : new Set(ALL_SOURCES)
  } catch {
    return new Set(ALL_SOURCES)
  }
}

function writeSourcesPref(sources: Set<LogSource>): void {
  try {
    localStorage.setItem(SOURCES_KEY, JSON.stringify([...sources]))
  } catch {
    /* ignore */
  }
}

function readMinLevel(): LogLevel {
  try {
    const raw = localStorage.getItem(LEVEL_KEY)
    if (raw && LEVEL_ORDER.includes(raw as LogLevel)) return raw as LogLevel
  } catch {
    /* ignore */
  }
  return 'debug'
}

function readQuery(): string {
  try {
    return localStorage.getItem(QUERY_KEY) ?? ''
  } catch {
    return ''
  }
}

const paneRef = ref<HTMLElement | null>(null)
const wordWrap = ref(readBoolPref(WRAP_KEY, true))
const autoScroll = ref(readBoolPref(AUTO_SCROLL_KEY, true))
const stickToBottom = ref(true)
const enabledSources = ref<Set<LogSource>>(readSourcesPref())
const minLevel = ref<LogLevel>(readMinLevel())
const query = ref(readQuery())

const filteredLogs = computed(() => {
  const q = query.value.trim().toLowerCase()
  const minIdx = LEVEL_ORDER.indexOf(minLevel.value)
  return layoutStore.state.logs.filter((entry) => {
    if (!enabledSources.value.has(entry.source)) return false
    if (LEVEL_ORDER.indexOf(entry.level) < minIdx) return false
    if (!q) return true
    return (
      entry.message.toLowerCase().includes(q) ||
      entry.source.toLowerCase().includes(q) ||
      entry.text.toLowerCase().includes(q)
    )
  })
})

function toggleWordWrap(): void {
  wordWrap.value = !wordWrap.value
  writeBoolPref(WRAP_KEY, wordWrap.value)
}

function toggleAutoScroll(): void {
  autoScroll.value = !autoScroll.value
  writeBoolPref(AUTO_SCROLL_KEY, autoScroll.value)
  if (autoScroll.value) {
    stickToBottom.value = true
    void scrollToBottom(true)
  }
}

function toggleSource(source: LogSource): void {
  const next = new Set(enabledSources.value)
  if (next.has(source)) {
    if (next.size <= 1) return
    next.delete(source)
  } else {
    next.add(source)
  }
  enabledSources.value = next
  writeSourcesPref(next)
}

function cycleMinLevel(): void {
  const idx = LEVEL_ORDER.indexOf(minLevel.value)
  minLevel.value = LEVEL_ORDER[(idx + 1) % LEVEL_ORDER.length]!
  try {
    localStorage.setItem(LEVEL_KEY, minLevel.value)
  } catch {
    /* ignore */
  }
}

function onQueryInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value
  query.value = value
  try {
    localStorage.setItem(QUERY_KEY, value)
  } catch {
    /* ignore */
  }
}

function clearQuery(): void {
  query.value = ''
  try {
    localStorage.removeItem(QUERY_KEY)
  } catch {
    /* ignore */
  }
}

function onScroll(): void {
  if (!autoScroll.value) return
  const el = paneRef.value
  if (!el?.clientHeight) return
  stickToBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 48
}

async function scrollToBottom(force = false): Promise<void> {
  await nextTick()
  const el = paneRef.value
  if (!el) return
  if (!force && (!autoScroll.value || !stickToBottom.value)) return
  el.scrollTop = el.scrollHeight
}

// The capped log array can rotate without changing length. A parked pane
// also needs to catch up when its dock becomes visible again.
watch(() => filteredLogs.value.at(-1), () => { void scrollToBottom() })
let resize: ResizeObserver | undefined
onMounted(() => {
  resize = new ResizeObserver(() => { void scrollToBottom() })
  if (paneRef.value) resize.observe(paneRef.value)
})
onBeforeUnmount(() => resize?.disconnect())

function onLogClick(entry: { file?: string | null; line?: number | null }): void {
  const selected = window.getSelection()?.toString()
  if (selected) return
  if (!entry.file && entry.line == null) return
  const path = entry.file ?? workspaceStore.state.activeEditorPath
  if (path) workspaceStore.navigate({ path, line: entry.line ?? undefined })
}

const levelLabel: Record<LogLevel, string> = {
  debug: 'DBG+',
  info: 'INF+',
  warn: 'WRN+',
  error: 'ERR'
}
</script>

<template>
  <div class="logs-root">
    <div class="logs-toolbar">
      <div class="filters">
        <button
          v-for="src in ALL_SOURCES"
          :key="src"
          type="button"
          class="chip"
          :class="[`src-${src}`, { active: enabledSources.has(src) }]"
          :title="`切换 ${src} 来源`"
          :aria-pressed="enabledSources.has(src)"
          @click="toggleSource(src)"
        >
          {{ src }}
        </button>
        <button
          type="button"
          class="chip level"
          :class="[`lvl-${minLevel}`, { active: minLevel !== 'debug' }]"
          :title="`最低级别（点击切换）：${minLevel}`"
          @click="cycleMinLevel"
        >
          {{ levelLabel[minLevel] }}
        </button>
        <div class="search">
          <input
            type="search"
            class="search-input"
            :value="query"
            placeholder="过滤…"
            spellcheck="false"
            @input="onQueryInput"
          />
          <button
            v-if="query"
            type="button"
            class="search-clear"
            title="清除过滤"
            @click="clearQuery"
          >
            ×
          </button>
        </div>
      </div>
      <div class="tools">
        <button
          type="button"
          class="tool-btn"
          :class="{ active: wordWrap }"
          :title="wordWrap ? '关闭自动换行' : '开启自动换行'"
          :aria-label="wordWrap ? '关闭自动换行' : '开启自动换行'"
          :aria-pressed="wordWrap"
          @click="toggleWordWrap"
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path
              d="M2 3.5h12M2 8h7.5a2.5 2.5 0 010 5H7"
              fill="none"
              stroke="currentColor"
              stroke-width="1.25"
              stroke-linecap="round"
            />
            <path
              d="M8.25 11.25L7 13.25l1.25 2"
              fill="none"
              stroke="currentColor"
              stroke-width="1.25"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
        <button
          type="button"
          class="tool-btn"
          :class="{ active: autoScroll }"
          :title="autoScroll ? '关闭自动滚动' : '开启自动滚动'"
          :aria-label="autoScroll ? '关闭自动滚动' : '开启自动滚动'"
          :aria-pressed="autoScroll"
          @click="toggleAutoScroll"
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path
              d="M3 3.5h10M3 12.5h10"
              fill="none"
              stroke="currentColor"
              stroke-width="1.25"
              stroke-linecap="round"
            />
            <path
              d="M8 5v5.5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.25"
              stroke-linecap="round"
            />
            <path
              d="M5.75 8.75L8 11.25l2.25-2.5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.25"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </div>
    </div>
    <div ref="paneRef" class="logs-pane" :class="{ wrap: wordWrap }" @scroll="onScroll">
      <div
        v-for="entry in filteredLogs"
        :key="entry.id"
        class="log-line"
        :class="[
          `lvl-${entry.level}`,
          { clickable: entry.file || entry.line }
        ]"
        :title="entry.file || entry.line ? '单击跳转（选中文本时可复制）' : undefined"
        @click="onLogClick(entry)"
      >
        <span class="log-time">[{{ entry.time }}]</span>
        <span class="log-src" :class="`src-${entry.source}`">[{{ entry.source }}]</span>
        <span class="log-msg">{{ entry.message }}</span>
      </div>
      <div v-if="filteredLogs.length === 0" class="empty muted">无匹配日志</div>
    </div>
  </div>
</template>

<style scoped>
.logs-root {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: #1a1a1a;
}

.logs-toolbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 6px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  min-width: 0;
}

.filters {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.chip {
  flex: 0 0 auto;
  margin: 0;
  padding: 1px 6px;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  color: #4a4a4a;
  font-size: 10px;
  font-family: var(--font-mono);
  line-height: 1.4;
  text-transform: uppercase;
  letter-spacing: 0.02em;
  cursor: pointer;
}

.chip:hover {
  color: #8a8a8a;
  background: rgba(255, 255, 255, 0.04);
}

.chip.active {
  color: #d0d0d0;
  border-color: rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.06);
}

.chip.active.src-app {
  color: #c8c8c8;
}
.chip.active.src-python {
  color: #9cdcfe;
  border-color: rgba(156, 220, 254, 0.35);
  background: rgba(156, 220, 254, 0.08);
}
.chip.active.src-main {
  color: #ce9178;
  border-color: rgba(206, 145, 120, 0.35);
  background: rgba(206, 145, 120, 0.08);
}
.chip.active.src-system {
  color: #dcdcaa;
  border-color: rgba(220, 220, 170, 0.35);
  background: rgba(220, 220, 170, 0.08);
}

.chip.level.active.lvl-info {
  color: #9cdcfe;
}
.chip.level.active.lvl-warn {
  color: #dcdcaa;
}
.chip.level.active.lvl-error {
  color: #f48771;
}

.search {
  position: relative;
  flex: 1 1 120px;
  min-width: 72px;
  max-width: 220px;
}

.search-input {
  width: 100%;
  box-sizing: border-box;
  margin: 0;
  padding: 2px 22px 2px 8px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 3px;
  background: #121212;
  color: #c8c8c8;
  font-size: 11px;
  font-family: var(--font-mono);
  outline: none;
}

.search-input:focus {
  border-color: rgba(156, 220, 254, 0.45);
}

.search-input::placeholder {
  color: #5a5a5a;
}

.search-clear {
  position: absolute;
  right: 2px;
  top: 50%;
  transform: translateY(-50%);
  width: 18px;
  height: 18px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 2px;
  background: transparent;
  color: #7a7a7a;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.search-clear:hover {
  color: #ddd;
  background: rgba(255, 255, 255, 0.06);
}

.tools {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 2px;
}

.tool-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 22px;
  margin: 0;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  color: #5c5c5c;
  cursor: pointer;
}

.tool-btn:hover {
  color: #9a9a9a;
  background: rgba(255, 255, 255, 0.05);
}

.tool-btn.active {
  color: #c8e0ff;
  border-color: rgba(156, 220, 254, 0.35);
  background: rgba(156, 220, 254, 0.1);
}

.tool-btn.active:hover {
  color: #e4f1ff;
}

.logs-pane {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 6px 0;
  user-select: text;
  -webkit-user-select: text;
  cursor: text;
}

.log-line {
  display: block;
  width: max-content;
  min-width: 100%;
  box-sizing: border-box;
  margin: 0;
  padding: 2px 10px;
  border: 0;
  background: transparent;
  color: #c8c8c8;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.45;
  text-align: left;
  white-space: pre;
  word-break: normal;
  user-select: text;
  -webkit-user-select: text;
}

.logs-pane.wrap .log-line {
  width: 100%;
  white-space: pre-wrap;
  word-break: break-all;
}

.log-time {
  color: #6a6a6a;
}

.log-src {
  margin-left: 4px;
  text-transform: uppercase;
}

.log-src.src-app {
  color: #8a8a8a;
}
.log-src.src-python {
  color: #9cdcfe;
}
.log-src.src-main {
  color: #ce9178;
}
.log-src.src-system {
  color: #dcdcaa;
}

.log-msg {
  margin-left: 6px;
}

.log-line.lvl-warn .log-msg {
  color: #dcdcaa;
}
.log-line.lvl-error .log-msg {
  color: #f48771;
}

.log-line.clickable {
  cursor: pointer;
}

.log-line.clickable:hover {
  background: rgba(255, 255, 255, 0.04);
}

.empty {
  padding: 12px 10px;
  font-size: 12px;
  color: #6a6a6a;
}
</style>

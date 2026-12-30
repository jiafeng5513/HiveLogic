<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { createIcon, createToolIcon } from '@tradecanvas/chart/widget'
import { snaps, tools, type Tool, type Snap } from '../learning/drawings'
import type { useLessonDrawings } from '../learning/useLessonDrawings'

const props = defineProps<{ drawing: ReturnType<typeof useLessonDrawings>; active?: boolean; expanded: boolean }>()
const { open, items, tool, snap, current, text, writing, clearing, hidden, hint, readout, status, allowed } = props.drawing
const input = ref<HTMLInputElement>()
watch(writing, active => { if (active) input.value?.focus({ preventScroll: true }) }, { flush: 'post' })

// Use the widget's public SVGs, never markup supplied by a lesson.
const icons: Record<Tool, string> = {
  segment: createToolIcon('trendLine'), ray: createToolIcon('ray'), horizontal: createToolIcon('horizontalLine'),
  channel: createToolIcon('parallelChannel'), rectangle: createToolIcon('rectangle'), arrow: createToolIcon('arrow'),
  text: createToolIcon('text'), measure: createToolIcon('measure')
}
const groups = ([
  { name: '线条', kinds: ['segment', 'ray', 'horizontal', 'channel'] },
  { name: '形状', kinds: ['rectangle', 'arrow'] }
] as const).map(g => ({ name: g.name, kinds: g.kinds.filter(k => allowed.includes(k)) })).filter(g => g.kinds.length)
const singles = (['text', 'measure'] as const).filter(k => allowed.includes(k))
const last = ref<Tool[]>(groups.map(g => g.kinds[0]))
const magnet = ref<Snap>('nearest')
const menu = ref<string>()
const rail = ref<HTMLElement>()
let trigger: HTMLElement | undefined

function closeMenu() { menu.value = undefined }
function choose(kind?: Tool) {
  closeMenu()
  props.drawing.choose(kind)
}
function setSnap(mode: Snap) {
  closeMenu()
  if (mode !== 'free') magnet.value = mode
  snap.value = mode
}
async function showMenu(name: string, event: Event) {
  const group = (event.currentTarget as HTMLElement).closest('.group')!
  trigger = group.querySelector<HTMLButtonElement>('.more')!
  menu.value = name
  await nextTick()
  const menuEl = rail.value?.querySelector('.choices')
  const target = menuEl?.querySelector('button[aria-pressed=true]') ?? menuEl?.querySelector('button')
  if (target instanceof HTMLElement) target.focus({ preventScroll: true })
}
function dismiss() {
  closeMenu()
  trigger?.focus({ preventScroll: true })
}
function menuKey(e: KeyboardEvent) {
  if (e.key === 'Escape' || e.key === 'ArrowLeft') {
    e.stopPropagation()
    e.preventDefault()
    dismiss()
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const options = Array.from(rail.value!.querySelectorAll<HTMLButtonElement>('.choices button'))
    const i = options.indexOf(document.activeElement as HTMLButtonElement)
    options[(i + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus()
  }
}
watch([open, () => props.active, () => props.expanded], closeMenu)
watch(menu, (name, _, cleanup) => {
  if (!name) return
  const outside = (e: Event) => { if (!rail.value?.contains(e.target as Node)) closeMenu() }
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('focusin', outside, true)
  cleanup(() => {
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('focusin', outside, true)
  })
})
</script>

<template>
  <section class="drawing" aria-label="我的作图" :inert="drawing.readonly.value">
    <div class="row">
      <button type="button" class="toggle" :disabled="status.locked" :aria-expanded="open" @click="open = !open"><span v-html="createIcon('penLine', 15)" />{{ open ? '收起作图' : '作图' }} · {{ items.length }}</button>
      <span role="status">{{ status.label }}</span>
      <div v-if="open && !writing && !clearing" class="actions">
        <button title="撤销" aria-label="撤销" :disabled="!drawing.history.canUndo" @click="drawing.step(false)" v-html="createIcon('undo', 16)" />
        <button title="重做" aria-label="重做" :disabled="!drawing.history.canRedo" @click="drawing.step(true)" v-html="createIcon('redo', 16)" />
        <button v-if="current?.kind === 'text'" title="改字" aria-label="改字" @click="drawing.edit" v-html="createIcon('textEdit', 16)" />
        <button title="删除选中标注" aria-label="删除" :disabled="!current" @click="drawing.remove" v-html="createIcon('eraser', 16)" />
        <button :title="hidden ? '显示我的标注' : '隐藏我的标注'" :aria-label="hidden ? '显示我的标注' : '隐藏我的标注'"
          :aria-pressed="hidden" :disabled="!items.length" @click="hidden = !hidden" v-html="createIcon(hidden ? 'eyeOff' : 'eye', 16)" />
        <button title="清除本图" aria-label="清除本图" :disabled="!items.length" @click="drawing.cancel(); clearing = true" v-html="createIcon('trash', 16)" />
      </div>
    </div>
    <div v-if="status.error" class="row" role="alert">
      <span>{{ status.error }}</span>
      <button v-if="!status.locked" @click="drawing.retry">重试保存</button>
      <button v-if="status.dirty" @click="drawing.saveDraft">另存草稿</button>
      <button @click="drawing.reload">重新载入</button>
    </div>
    <template v-if="open">
      <div v-if="clearing" class="row" role="alertdialog" aria-label="确认清除本图">
        清除本图的 {{ items.length }} 个个人标注？
        <button @click="drawing.cancel">取消</button><button @click="drawing.clear">确认清除</button>
      </div>
      <form v-else-if="writing" class="row" @submit.prevent="drawing.saveText">
        <input ref="input" v-model="text" aria-label="标注文字" maxlength="200" placeholder="输入文字" />
        <button type="submit">确认</button><button type="button" @click="drawing.cancel">取消</button>
      </form>
      <div v-if="!clearing" class="status">
        <span class="hint" :title="hint">{{ hidden ? '个人标注已隐藏，选择工具后自动显示' : hint }}</span>
        <span class="readout" :title="readout">{{ readout }}</span>
      </div>
    </template>
  </section>
  <aside v-if="open" ref="rail" class="drawing-rail" aria-label="作图工具" :inert="clearing || writing || drawing.readonly.value">
    <button title="光标" aria-label="光标" :aria-pressed="!tool" @click="choose()" v-html="createIcon('crosshairCursor', 20)" />
    <div v-for="(group, i) in groups" :key="group.name" class="group" @contextmenu.prevent="showMenu(group.name, $event)"
      @keydown.right.prevent="showMenu(group.name, $event)">
      <button :title="tools[last[i]]" :aria-label="tools[last[i]]" :aria-pressed="tool === last[i]"
        @click="choose(last[i])" v-html="icons[last[i]]" />
      <button class="more" :aria-label="group.name + '工具'" :title="group.name + '工具'" :aria-expanded="menu === group.name"
        @click="menu === group.name ? closeMenu() : showMenu(group.name, $event)" v-html="createIcon('chevronRight', 12)" />
      <div v-if="menu === group.name" class="choices" @keydown="menuKey">
        <button v-for="kind in group.kinds" :key="kind" :aria-pressed="tool === kind"
          @click="last[i] = kind; choose(kind); dismiss()"><span v-html="icons[kind]" />{{ tools[kind] }}</button>
      </div>
    </div>
    <button v-for="kind in singles" :key="kind" :title="tools[kind]" :aria-label="tools[kind]"
      :aria-pressed="tool === kind" @click="choose(kind)" v-html="icons[kind]" />
    <div class="group magnet" @contextmenu.prevent="showMenu('吸附', $event)" @keydown.right.prevent="showMenu('吸附', $event)">
      <button :title="'吸附：' + snaps[snap]" :aria-label="'吸附：' + snaps[snap]" :aria-pressed="snap !== 'free'"
        @click="setSnap(snap === 'free' ? magnet : 'free')" v-html="createIcon('magnet', 19)" />
      <button class="more" aria-label="吸附模式" title="吸附模式" :aria-expanded="menu === '吸附'"
        @click="menu === '吸附' ? closeMenu() : showMenu('吸附', $event)" v-html="createIcon('chevronRight', 12)" />
      <div v-if="menu === '吸附'" class="choices" @keydown="menuKey">
        <button v-for="(label, mode) in snaps" :key="mode" :aria-pressed="snap === mode" @click="setSnap(mode); dismiss()">
          <span v-html="snap === mode ? createIcon('check', 16) : ''" />{{ label }}
        </button>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.drawing { grid-area:1/1/2/-1; padding:0 12px 6px; font-size:12px; line-height:1.5; color:var(--text-muted); user-select:none }
[inert] { opacity:.45 }
.row, .actions, .status { display:flex; gap:6px; align-items:center; flex-wrap:wrap }
.actions { gap:1px; margin-left:auto }
.status { margin-top:3px; justify-content:space-between; gap:0 12px; flex-wrap:nowrap; height:19px }
.hint { min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
button, input { color:var(--text); border-radius:5px; border:0 }
button { display:inline-flex; align-items:center; justify-content:center; padding:0; height:26px; min-width:26px }
.row > button, input { padding:3px 7px; background:var(--bg-elevated); gap:5px }
button:hover:not(:disabled) { background:var(--bg-active) }
button:disabled { opacity:.45; cursor:default }
button[aria-pressed=true], button[aria-expanded=true] { background:var(--accent-soft); color:var(--accent) }
button:focus-visible { outline:1px solid var(--accent); outline-offset:-1px }
button span { display:flex }
input { flex:1; min-width:90px; user-select:text }
.readout { flex-shrink:0; max-width:100%; color:#ffd076; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-variant-numeric:tabular-nums }
.drawing-rail { grid-area:2/1; position:relative; z-index:1; display:flex; flex-direction:column; align-items:flex-start;
  gap:2px; padding:4px; width:45px; border-right:1px solid var(--border); background:var(--bg-app); user-select:none }
.drawing-rail button { height:clamp(31px, 4vh, 36px); width:30px; font-size:13px }
.group { display:flex; align-items:center }
.group .more { min-width:12px; width:12px; margin-left:-1px }
.magnet { border-top:1px solid var(--border); padding-top:4px; margin-top:2px }
.choices { position:absolute; top:34px; left:100%; width:142px; background:var(--bg-elevated); padding:4px;
  border:1px solid var(--border); border-radius:7px; box-shadow:0 6px 18px #0006 }
.magnet .choices { top:auto; bottom:2px }
.choices button { justify-content:flex-start; width:100%; height:30px; gap:10px; padding:0 10px }
.choices span { width:20px; justify-content:center }
</style>

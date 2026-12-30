import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { Attempt, LessonBar, Reference } from '../../../shared/courses'
import { contains, drawingLayer } from './drawingLayer'
import { createWriter, registerWriter, type ExerciseLocation, type ExerciseStatus } from './exerciseSession'
import {
  describePoint, drawingHistory, measurement, pointCount, safeText, snapAnchor, tools, translate, validShape,
  type Anchor, type Drawing, type Point, type Snap, type Tool
} from './drawings'

type Press = {
  pointer: number; start: Point; anchor: Anchor; moved: boolean
  item?: Drawing; handle: number; preview?: Drawing
}

export function useLessonDrawings(bars: LessonBar[], redraw: () => void, readBar: (bar: LessonBar) => void,
  location?: ExerciseLocation, allowed: Tool[] = Object.keys(tools) as Tool[], inherited?: Drawing[]) {
  const index = new Map(bars.map((bar, i) => [bar.time, i]))
  const history = drawingHistory()
  const items = shallowRef<Drawing[]>(history.items)
  const open = ref(false), hidden = ref(false), clearing = ref(false)
  const tool = ref<Tool>(), snap = ref<Snap>('nearest'), selected = ref<string>()
  const points = shallowRef<Anchor[]>([]), hover = shallowRef<Anchor>()
  const text = ref(''), editing = ref(false), message = ref('')
  const current = computed(() => items.value.find(d => d.id === selected.value))
  let press: Press | undefined
  let host: HTMLElement | undefined
  let serial = 0
  const status = shallowRef<ExerciseStatus>({ label: '预览 · 仅本次有效' })
  const first = shallowRef<Attempt>()
  const reference = shallowRef<Reference>()
  const referenceError = ref('')
  const mode = ref<'mine' | 'original' | 'answer' | 'compare'>('mine')
  const frozen = ref(false), revealing = ref(false), revealError = ref('')
  const readonly = computed(() => frozen.value || mode.value === 'answer' || mode.value === 'original' || revealing.value)
  let disposed = false
  onBeforeUnmount(() => { disposed = true })
  function restore(restored: Drawing[], attempt?: Attempt) {
    choose()
    history.restore(restored)
    items.value = restored
    first.value = attempt
    reference.value = undefined
    referenceError.value = ''
    revealError.value = ''
    mode.value = 'mine'
    frozen.value = false
    serial = Math.max(0, ...restored.map(item => Number(item.id.slice(1))))
    redraw()
  }
  const writer = location && !location.preview ? createWriter(location.key, async op => {
    const result = await window.api.courses(location.root, op)
    if (!('revision' in result)) throw new Error('练习响应无效')
    return result
  }, state => { status.value = state }, restore) : undefined
  if (location?.preview && inherited) restore(inherited.slice())
  if (writer && location) {
    onBeforeUnmount(registerWriter(writer, location.key))
    void writer.load()
  }
  function reload() {
    if (writer && (!writer.dirty() || window.confirm('放弃本图未保存的修改，重新载入工作区记录？'))) {
      choose()
      open.value = false
      void writer.load()
    }
  }
  async function saveDraft() {
    const path = await writer?.draft()
    if (path) window.alert('草稿副本已保存，不会覆盖当前练习。\n' + path)
  }

  async function reveal(target: string) {
    if (!location || disposed || status.value.locked || revealing.value) return
    revealError.value = ''
    if (press || tool.value || editing.value || clearing.value) {
      revealError.value = '请先完成当前操作或按 Esc 取消。'
      return
    }
    const blank = !first.value && !items.value.length
    if (blank && !window.confirm('还没有标注。以空白作答固定本阶段的首次记录并揭晓？')) return
    revealing.value = true
    try {
      if (!writer) first.value ??= { at: new Date().toISOString(), drawings: items.value.slice() }
      const result = writer ? await writer.reveal(target, blank) : await window.api.courses(location.root, {
        action: 'previewReveal', key: location.key, target
      })
      if (disposed || !result) return
      if ('firstAttempt' in result && result.firstAttempt) first.value = result.firstAttempt
      if ('revealError' in result && result.revealError) throw Error(result.revealError)
      if ('reference' in result && result.reference) {
        reference.value = result.reference
        mode.value = 'compare'
        hidden.value = false
        redraw()
      }
      if ('blocks' in result) return result.blocks
    } catch (e) {
      if (!disposed) {
        if (target === 'reference' && String(e).includes('参考格式无效')) {
          referenceError.value = String(e) + '。修复参考文件后重载本章。'
        } else revealError.value = String(e)
      }
    }
    finally { revealing.value = false }
    return undefined
  }

  watch([mode, frozen], () => {
    if (readonly.value) choose()
    hidden.value = false
    redraw()
  })

  const layer = drawingLayer(index, () => {
    const answer = mode.value === 'answer' || mode.value === 'compare' ? reference.value?.drawings : undefined
    if (mode.value === 'original' || mode.value === 'answer' || hidden.value) return { items: [], reference: answer }
    if (frozen.value) return { items: first.value?.drawings ?? [], frozen: true, reference: answer }
    const preview = press?.preview
    const committed = preview ? items.value.map(d => d.id === preview.id ? preview : d) : items.value
    const pending = [...points.value]
    if (press?.moved && !press.item && !pending.length) pending.push(press.anchor)
    if (hover.value) pending.push(hover.value)
    return {
      items: committed, selected: open.value ? selected.value : undefined, reference: answer,
      draft: tool.value && pending.length ? { kind: tool.value, id: '', points: pending } : undefined,
      cursor: hover.value
    }
  })

  function release() {
    const id = press?.pointer
    press = undefined
    if (id !== undefined && host?.hasPointerCapture(id)) host.releasePointerCapture(id)
    hover.value = undefined
    redraw()
  }

  function cancel() {
    release()
    points.value = []
    tool.value = undefined
    clearing.value = editing.value = false
    message.value = text.value = ''
    redraw()
  }

  function choose(kind?: Tool) {
    if (kind && !allowed.includes(kind)) return
    cancel()
    selected.value = undefined
    if (kind) hidden.value = false
    tool.value = kind
    redraw()
  }

  function commit(next: Drawing[], selection?: string) {
    history.commit(next)
    items.value = next
    writer?.change(next)
    choose()
    selected.value = selection
    redraw()
  }

  function step(redo: boolean) {
    choose()
    if (redo) history.redo()
    else history.undo()
    if (items.value !== history.items) {
      items.value = history.items
      writer?.change(history.items)
    }
    redraw()
  }

  function remove() {
    if (current.value) commit(items.value.filter(d => d !== current.value))
  }

  function saveText() {
    if (!safeText(text.value)) { message.value = '请输入 1～200 字纯文字，不含标签或链接'; return }
    if (editing.value) {
      commit(items.value.map(d => d === current.value ? { ...d, text: text.value.trim() } : d), selected.value)
    } else if (points.value[0]) finish('text', points.value)
  }

  function finish(kind: Tool, anchors: Anchor[]) {
    if (items.value.length >= 100) { message.value = '本图已有 100 个标注，请先删除部分标注'; return }
    if (!validShape(kind, anchors)) { message.value = '锚点重合或范围无效，请重新取点'; return }
    const item: Drawing = { id: `d${++serial}`, kind, points: anchors }
    if (kind === 'text') item.text = text.value.trim()
    commit([...items.value, item], item.id)
  }

  function place(kind: Tool, anchor: Anchor) {
    const next = [...points.value, anchor]
    if (kind === 'channel' && next.length === 2 && next[0].time === anchor.time) {
      message.value = '基准线需选择两个不同时刻'; return
    }
    if (kind === 'text' || next.length < pointCount(kind)) points.value = next
    else finish(kind, next)
  }

  const writing = computed(() => editing.value || (tool.value === 'text' && !!points.value.length))
  const hint = computed(() => {
    if (message.value) return message.value
    if (writing.value) return '输入纯文字，回车确认'
    if (tool.value) return `${tools[tool.value]} · 取第 ${points.value.length + 1}/${pointCount(tool.value)} 点 · Esc 取消`
    if (current.value) return `${tools[current.value.kind]} · 拖动圆点修改，拖动图形移动`
    return '点击选择标注 · 空白处拖动平移'
  })
  const readout = computed(() => {
    if (hover.value) return describePoint(hover.value)
    if (points.value.length) return describePoint(points.value[points.value.length - 1])
    const item = current.value
    if (!item) return ''
    if (item.kind === 'measure') return measurement(item.points, index)
    return item.points.map(describePoint).join(' → ')
  })

  function local(e: PointerEvent) {
    const rect = host!.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  function pointAt(p: Point) {
    const frame = layer.frame
    if (!frame || !contains(frame.box, p)) return
    const anchor = snapAnchor(bars, frame.scale, p, snap.value)
    // Captured drawing gestures don't always emit TradeCanvas crosshairMove.
    if (anchor) readBar(bars[index.get(anchor.time)!])
    return anchor
  }
  function down(e: PointerEvent) {
    const frame = layer.frame
    if (readonly.value || !open.value || hidden.value || !frame || press || !e.isPrimary || e.button !== 0) return
    const start = local(e)
    if (!contains(frame.box, start)) return
    if (clearing.value || writing.value) { e.preventDefault(); e.stopImmediatePropagation(); return }
    const hit = tool.value ? undefined : layer.hit(start, selected.value)
    const item = items.value.find(d => d.id === hit?.id)
    selected.value = item?.id
    message.value = ''
    redraw()
    if (!tool.value && !item) return
    const anchor = pointAt(start)
    if (!anchor) return
    e.preventDefault()
    e.stopImmediatePropagation()
    host!.focus({ preventScroll: true })
    host!.setPointerCapture(e.pointerId)
    press = { pointer: e.pointerId, start, anchor, moved: false, item, handle: hit?.handle ?? -1 }
    hover.value = item ? undefined : anchor
  }

  function move(e: PointerEvent) {
    const frame = layer.frame
    if (!frame || !open.value || writing.value || (!tool.value && !press)) return
    const p = local(e)
    const { scale } = frame
    const anchor = pointAt(p)
    if (!press) { hover.value = anchor; redraw(); return }
    if (press.pointer !== e.pointerId) return
    e.stopImmediatePropagation()
    const { start, item, handle } = press
    if (Math.hypot(p.x - start.x, p.y - start.y) >= 3) press.moved = true
    hover.value = anchor
    if (item && press.moved && anchor) {
      const next = handle >= 0 ? item.points.map((a, i) => i === handle ? anchor : a) :
        translate(item.points, bars, index, scale.xToIndex(p.x) - scale.xToIndex(start.x),
          scale.yToPrice(p.y) - scale.yToPrice(start.y))
      hover.value = next[handle < 0 ? 0 : handle]
      press.preview = validShape(item.kind, next) ? { ...item, points: next } : undefined
    }
    redraw()
  }

  function up(e: PointerEvent) {
    if (press?.pointer !== e.pointerId) return
    move(e)
    const { item, moved, preview, anchor } = press
    const end = hover.value
    release()
    if (!end) return
    if (item) {
      if (preview && preview.points !== item.points) commit(items.value.map(d => d === item ? preview : d), item.id)
      return
    }
    const kind = tool.value
    if (!kind) return
    if (moved && !points.value.length && pointCount(kind) > 1) place(kind, anchor)
    place(kind, end)
    redraw()
  }

  function key(e: KeyboardEvent) {
    if (readonly.value || !open.value || e.defaultPrevented || e.isComposing || e.keyCode === 229) return
    const input = e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable=true]')
    if (e.key === 'Escape' && (tool.value || press || clearing.value || editing.value)) cancel()
    else if (input) return
    else if ((e.ctrlKey || e.metaKey) && ['c', 'v', 'x'].includes(e.key.toLowerCase())) {
      // Keep TradeCanvas's page-wide drawing clipboard out of the exercise.
      e.stopPropagation()
      return
    } else if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
      step(e.shiftKey || e.key.toLowerCase() === 'y')
    } else if (['Delete', 'Backspace'].includes(e.key) && current.value) remove()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const listeners = new AbortController()
  function attach(el: HTMLElement) {
    host = el
    const opts = { capture: true, signal: listeners.signal }
    el.addEventListener('pointerdown', down, opts)
    el.addEventListener('pointermove', move, opts)
    el.addEventListener('pointerup', up, opts)
    el.addEventListener('pointerleave', () => { if (!press) release() }, opts)
    for (const type of ['pointercancel', 'lostpointercapture']) {
      el.addEventListener(type, () => { if (press) release() }, opts)
    }
    window.addEventListener('blur', release, { signal: listeners.signal })
  }
  watch(open, () => choose())
  watch(hidden, hide => { if (hide) choose(); else redraw() })
  watch(snap, release)
  onBeforeUnmount(() => listeners.abort())
  return { plugin: layer.plugin, attach, key, cancel, release, open, hidden, tool, choose, snap,
    reveal, first, reference, referenceError, mode, frozen, readonly, revealing, revealError,
    status, allowed, reload, saveDraft, retry: () => writer?.flush(),
    items, current, history, step, remove, clearing, clear: () => commit([]), hint, readout,
    text, writing, saveText, edit() { text.value = current.value?.text ?? ''; editing.value = true } }
}

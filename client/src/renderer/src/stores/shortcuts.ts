import { computed, reactive, ref } from 'vue'
import {
  chord,
  chordFromEvent,
  chordsEqual,
  formatChord,
  formatChords,
  isMac,
  parseChord,
  type Chord
} from '../utils/shortcutChord'

export type ShortcutId =
  | 'save'
  | 'saveAll'
  | 'quickOpen'
  | 'workspaceSearch'
  | 'navBack'
  | 'navForward'
  | 'toggleEditorExpand'
  | 'nextProblem'
  | 'prevProblem'
  | 'gotoDefinition'
  | 'peekDefinition'
  | 'findReferences'
  | 'documentSymbols'

export type ShortcutGroup = '文件' | '导航' | '布局' | '问题' | '代码'

export type ShortcutDef = {
  id: ShortcutId
  title: string
  group: ShortcutGroup
  defaults: { mac: Chord[]; win: Chord[] }
}

export type ReservedShortcut = {
  title: string
  chords: { mac: Chord[]; win: Chord[] }
}

const STORAGE_KEY = 'hivelogic.shortcuts'

export const SHORTCUTS: ShortcutDef[] = [
  { id: 'save', title: '保存当前文件', group: '文件', defaults: { mac: [chord('KeyS', { mod: true })], win: [chord('KeyS', { mod: true })] } },
  { id: 'saveAll', title: '全部保存', group: '文件', defaults: { mac: [chord('KeyS', { mod: true, alt: true })], win: [chord('KeyS', { mod: true, alt: true })] } },
  { id: 'quickOpen', title: '快速打开', group: '导航', defaults: { mac: [chord('KeyP', { mod: true })], win: [chord('KeyP', { mod: true })] } },
  { id: 'workspaceSearch', title: '工作区搜索', group: '导航', defaults: { mac: [chord('KeyF', { mod: true, shift: true })], win: [chord('KeyF', { mod: true, shift: true })] } },
  { id: 'navBack', title: '后退', group: '导航', defaults: { mac: [chord('Minus', { ctrl: true })], win: [chord('ArrowLeft', { alt: true })] } },
  { id: 'navForward', title: '前进', group: '导航', defaults: { mac: [chord('Minus', { ctrl: true, shift: true })], win: [chord('ArrowRight', { alt: true })] } },
  {
    id: 'toggleEditorExpand',
    title: '最大化或还原编辑区',
    group: '布局',
    defaults: {
      mac: [chord('KeyE', { mod: true, alt: true }), chord('F11', { ctrl: true })],
      win: [chord('KeyE', { mod: true, alt: true }), chord('F11', { mod: true })]
    }
  },
  { id: 'nextProblem', title: '下一个问题', group: '问题', defaults: { mac: [chord('F8')], win: [chord('F8')] } },
  { id: 'prevProblem', title: '上一个问题', group: '问题', defaults: { mac: [chord('F8', { shift: true })], win: [chord('F8', { shift: true })] } },
  { id: 'gotoDefinition', title: '转到定义', group: '代码', defaults: { mac: [chord('F12')], win: [chord('F12')] } },
  { id: 'peekDefinition', title: '内联查看定义', group: '代码', defaults: { mac: [chord('F12', { alt: true })], win: [chord('F12', { alt: true })] } },
  { id: 'findReferences', title: '查找引用', group: '代码', defaults: { mac: [chord('F12', { shift: true })], win: [chord('F12', { shift: true })] } },
  { id: 'documentSymbols', title: '当前文件符号', group: '代码', defaults: { mac: [chord('KeyO', { mod: true, shift: true })], win: [chord('KeyO', { mod: true, shift: true })] } }
]

/** Built-in editor / system chords that HiveLogic does not own. */
export const RESERVED_SHORTCUTS: ReservedShortcut[] = [
  { title: '编辑器内查找', chords: { mac: [chord('KeyF', { mod: true })], win: [chord('KeyF', { mod: true })] } },
  { title: '编辑器内替换', chords: { mac: [chord('KeyF', { mod: true, alt: true })], win: [chord('KeyH', { mod: true })] } },
  { title: '撤销', chords: { mac: [chord('KeyZ', { mod: true })], win: [chord('KeyZ', { mod: true })] } },
  { title: '重做', chords: { mac: [chord('KeyZ', { mod: true, shift: true })], win: [chord('KeyY', { mod: true }), chord('KeyZ', { mod: true, shift: true })] } },
  { title: '全选', chords: { mac: [chord('KeyA', { mod: true })], win: [chord('KeyA', { mod: true })] } },
  { title: '复制', chords: { mac: [chord('KeyC', { mod: true })], win: [chord('KeyC', { mod: true })] } },
  { title: '粘贴', chords: { mac: [chord('KeyV', { mod: true })], win: [chord('KeyV', { mod: true })] } },
  { title: '剪切', chords: { mac: [chord('KeyX', { mod: true })], win: [chord('KeyX', { mod: true })] } },
  { title: '用所选内容查找', chords: { mac: [chord('KeyE', { mod: true })], win: [] } },
  { title: '光标移到行尾并选择', chords: { mac: [chord('KeyE', { ctrl: true, shift: true })], win: [] } }
]

const defs = new Map(SHORTCUTS.map((item) => [item.id, item]))

function platformDefaults(id: ShortcutId): Chord[] {
  const def = defs.get(id)
  if (!def) return []
  return (isMac ? def.defaults.mac : def.defaults.win).map((item) => ({ ...item }))
}

function readStored(): Partial<Record<ShortcutId, Chord[]>> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Record<string, unknown>
    const next: Partial<Record<ShortcutId, Chord[]>> = {}
    for (const def of SHORTCUTS) {
      const list = raw[def.id]
      if (!Array.isArray(list)) continue
      next[def.id] = list.map(parseChord).filter((item): item is Chord => !!item)
    }
    return next
  } catch {
    return {}
  }
}

function buildBindings(): Record<ShortcutId, Chord[]> {
  const stored = typeof localStorage === 'undefined' ? {} : readStored()
  const next = {} as Record<ShortcutId, Chord[]>
  for (const def of SHORTCUTS) {
    next[def.id] = stored[def.id] ? stored[def.id]!.map((item) => ({ ...item })) : platformDefaults(def.id)
  }
  return next
}

export const shortcutBindings = reactive<Record<ShortcutId, Chord[]>>(buildBindings())
export const recordingShortcut = ref<ShortcutId | null>(null)
export const shortcutQuery = ref('')

function persist(): void {
  const payload: Partial<Record<ShortcutId, Chord[]>> = {}
  for (const def of SHORTCUTS) {
    const current = shortcutBindings[def.id]
    const defaults = platformDefaults(def.id)
    const same =
      current.length === defaults.length &&
      current.every((item, index) => chordsEqual(item, defaults[index]))
    if (!same) payload[def.id] = current.map((item) => ({ ...item }))
    if (!current.length) payload[def.id] = []
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
}

export function bindingsFor(id: ShortcutId): Chord[] {
  return shortcutBindings[id] || []
}

export function formatShortcut(id: ShortcutId): string {
  return formatChords(bindingsFor(id))
}

export function shortcutMatches(id: ShortcutId, event: KeyboardEvent): boolean {
  const got = chordFromEvent(event)
  return !!got && bindingsFor(id).some((item) => chordsEqual(item, got))
}

export function setShortcutBindings(id: ShortcutId, chords: Chord[]): void {
  shortcutBindings[id] = chords.map((item) => ({ ...item }))
  persist()
}

export function resetShortcut(id: ShortcutId): void {
  shortcutBindings[id] = platformDefaults(id)
  persist()
}

export function resetAllShortcuts(): void {
  for (const def of SHORTCUTS) shortcutBindings[def.id] = platformDefaults(def.id)
  persist()
}

export type ShortcutConflict = {
  chord: Chord
  others: string[]
}

export function conflictsFor(id: ShortcutId): ShortcutConflict[] {
  const mine = bindingsFor(id)
  const result: ShortcutConflict[] = []
  for (const item of mine) {
    const others: string[] = []
    for (const def of SHORTCUTS) {
      if (def.id === id) continue
      if (bindingsFor(def.id).some((other) => chordsEqual(other, item))) others.push(def.title)
    }
    const reserved = isMac ? RESERVED_SHORTCUTS : RESERVED_SHORTCUTS
    for (const entry of reserved) {
      const chords = isMac ? entry.chords.mac : entry.chords.win
      if (chords.some((other) => chordsEqual(other, item))) others.push(entry.title)
    }
    if (others.length) result.push({ chord: item, others })
  }
  return result
}

export function conflictText(id: ShortcutId): string {
  const hits = conflictsFor(id)
  if (!hits.length) return ''
  return hits
    .map((hit) => `${formatChord(hit.chord)} 与 ${hit.others.join('、')} 冲突`)
    .join('；')
}

export const shortcutRows = computed(() => {
  const q = shortcutQuery.value.trim().toLowerCase()
  return SHORTCUTS.filter((def) => {
    if (!q) return true
    const blob = [def.title, def.group, formatShortcut(def.id), conflictText(def.id)].join(' ').toLowerCase()
    return blob.includes(q)
  })
})

export const shortcutGroups = computed(() => {
  const groups: { group: ShortcutGroup; rows: ShortcutDef[] }[] = []
  for (const row of shortcutRows.value) {
    const last = groups[groups.length - 1]
    if (!last || last.group !== row.group) groups.push({ group: row.group, rows: [row] })
    else last.rows.push(row)
  }
  return groups
})

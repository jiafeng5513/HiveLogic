export type Chord = {
  /** Command on macOS, Control on Windows. */
  mod: boolean
  /** Physical Control. On Windows this is the same as mod. */
  ctrl: boolean
  alt: boolean
  shift: boolean
  code: string
}

export const isMac =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

const KEY_LABELS: Record<string, string> = {
  Minus: '−',
  Equal: '=',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  Space: 'Space',
  Enter: 'Enter',
  Backspace: 'Backspace',
  Tab: 'Tab',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`'
}

export function chord(
  code: string,
  mods: Partial<Omit<Chord, 'code'>> = {}
): Chord {
  const next: Chord = {
    mod: !!mods.mod,
    ctrl: !!mods.ctrl,
    alt: !!mods.alt,
    shift: !!mods.shift,
    code
  }
  if (!isMac && next.mod) next.ctrl = true
  if (!isMac && next.ctrl) next.mod = true
  return next
}

export function chordKey(value: Chord): string {
  return [
    value.mod ? 'M' : '',
    value.ctrl && (isMac || !value.mod) ? 'C' : '',
    value.alt ? 'A' : '',
    value.shift ? 'S' : '',
    value.code
  ].join('+')
}

export function chordsEqual(a: Chord, b: Chord): boolean {
  return chordKey(a) === chordKey(b)
}

export function labelForCode(code: string): string {
  if (KEY_LABELS[code]) return KEY_LABELS[code]
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  if (code.startsWith('Numpad')) return 'Num' + code.slice(6)
  return code
}

export function formatChord(value: Chord, mac = isMac): string {
  const parts: string[] = []
  if (mac) {
    if (value.ctrl) parts.push('⌃')
    if (value.alt) parts.push('⌥')
    if (value.shift) parts.push('⇧')
    if (value.mod) parts.push('⌘')
    parts.push(labelForCode(value.code))
    return parts.join('')
  }
  if (value.mod || value.ctrl) parts.push('Ctrl')
  if (value.alt) parts.push('Alt')
  if (value.shift) parts.push('Shift')
  parts.push(labelForCode(value.code))
  return parts.join('+')
}

export function formatChords(values: Chord[], mac = isMac): string {
  return values.map((item) => formatChord(item, mac)).join(' 或 ')
}

function eventCode(event: KeyboardEvent): string {
  if (event.code && event.code !== 'Unidentified') return event.code
  if (event.key.length === 1) return 'Key' + event.key.toUpperCase()
  return event.key
}

export function chordFromEvent(event: KeyboardEvent, mac = isMac): Chord | null {
  if (event.isComposing) return null
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS'].includes(event.key)) return null
  const code = eventCode(event)
  if (!code) return null
  return chord(code, {
    mod: mac ? event.metaKey : event.ctrlKey,
    ctrl: mac ? event.ctrlKey : event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey
  })
}

export function eventMatchesChord(event: KeyboardEvent, value: Chord, mac = isMac): boolean {
  const got = chordFromEvent(event, mac)
  return !!got && chordsEqual(got, value)
}

export function parseChord(raw: unknown): Chord | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Partial<Chord>
  if (typeof item.code !== 'string' || !item.code) return null
  return chord(item.code, {
    mod: !!item.mod,
    ctrl: !!item.ctrl,
    alt: !!item.alt,
    shift: !!item.shift
  })
}

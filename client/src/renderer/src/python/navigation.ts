import * as monaco from 'monaco-editor'
import type { Hit } from '../utils/editorSearch'
import type { CodeTarget } from '../../../shared/language'
import { workspaceStore } from '../stores/workspace'
import { languageDocument, paths } from '../stores/language'
import { openText } from '../stores/editorDocuments'
import { picker, codeHits } from '../stores/editorNavigation'
import { toWorkspaceRelative } from '../utils/workspacePaths'

export type NavigationAction = 'definition' | 'peek' | 'references' | 'documentSymbol'
const commands: [NavigationAction, string][] = [
  ['definition', '转到定义'],
  ['peek', '内联查看定义'],
  ['references', '查找引用'],
  ['documentSymbol', '当前文件符号']
]
const navigationRunners: Array<(action: NavigationAction) => void> = []

export function runEditorNavigation(action: NavigationAction): void {
  navigationRunners.at(-1)?.(action)
}

function label(path: string) {
  return toWorkspaceRelative(workspaceStore.workspacePath.value, path) ?? path
}

// Load each referenced file once. Preserve all locations even if a file disappears.
async function sourceLines(hits: Hit[]) {
  const groups = new Map<string, Hit[]>()
  for (const hit of hits) {
    if (!groups.has(hit.path)) groups.set(hit.path, [])
    groups.get(hit.path)!.push(hit)
  }
  for (const [path, group] of groups) {
    if (codeHits.value !== hits) return
    try {
      const lines = (openText(path) ?? await window.api.readTextFile(path)).split(/\r?\n/)
      for (const hit of group) {
        const column = (hit.column ?? 1) - 1
        hit.excerpt = lines[(hit.line ?? 1) - 1]?.slice(Math.max(0, column - 60), column + 100).trim()
      }
    } catch { /* The location remains searchable by name. */ }
  }
}

let dismissPeek: (() => void) | undefined

export function mouseHistory(event: MouseEvent) {
  if (!workspaceStore.state.current || (event.button !== 3 && event.button !== 4) ||
      document.querySelector('dialog[open]')) return
  event.preventDefault()
  event.stopPropagation()
  if (event.type !== 'mousedown') return
  if (event.button === 3 && dismissPeek) dismissPeek()
  else workspaceStore.go(event.button === 3 ? 'back' : 'forward')
}

export function attachNavigation(editor: monaco.editor.IStandaloneCodeEditor) {
  let serial = 0
  let zone: string | undefined
  let scrollTop = 0
  function close() {
    serial++
    if (dismissPeek === dismiss) dismissPeek = undefined
    if (zone) {
      const id = zone
      zone = undefined
      editor.changeViewZones(accessor => accessor.removeZone(id))
      editor.setScrollTop(scrollTop)
    }
  }
  function dismiss() {
    close()
    editor.focus()
  }
  function inline(line: number, title: string, body?: string, target?: CodeTarget) {
    const node = document.createElement('div')
    scrollTop = editor.getScrollTop()
    node.className = 'python-peek'
    node.style.maxWidth = editor.getLayoutInfo().contentWidth + 'px'
    node.addEventListener('wheel', e => e.stopPropagation())
    const header = document.createElement('button')
    header.textContent = title
    header.onclick = () => {
      close()
      if (target) workspaceStore.navigate(target)
      else editor.focus()
    }
    dismissPeek?.()
    dismissPeek = dismiss
    const closeButton = document.createElement('button')
    closeButton.textContent = '×'
    closeButton.title = '关闭 (Esc)'
    closeButton.onclick = dismiss
    node.append(closeButton, header)
    if (body) {
      const pre = document.createElement('pre')
      pre.textContent = body
      node.append(pre)
    }
    editor.changeViewZones(accessor => {
      // Let the preview buttons receive clicks without starting Monaco's text selection.
      zone = accessor.addZone({ afterLineNumber: line, heightInLines: body ? 10 : 2, domNode: node })
    })
    editor.revealLineInCenter(line)
  }

  async function run(action: NavigationAction, pos = editor.getPosition()) {
    const model = editor.getModel()
    if (!model || !pos || !paths.has(model)) return
    close()
    const ticket = serial
    const doc = languageDocument(model)
    if (!doc) return inline(pos.lineNumber, '语言服务尚未就绪')
    const result = await doc.query({ kind: action === 'peek' ? 'definition' : action,
      position: { line: pos.lineNumber - 1, character: pos.column - 1 } })
    const current = () => ticket === serial && doc.valid() && editor.hasTextFocus()
    if (!current()) return
    const targets = result && 'targets' in result ? result.targets : []
    const first = targets[0]
    if (!first) return inline(pos.lineNumber, '未找到匹配的' + (action === 'references' ? '引用' : action === 'documentSymbol' ? '符号' : '定义'))
    if (action === 'definition' && targets.length === 1) {
      workspaceStore.navigate(first)
    } else if (action === 'peek') {
      try {
        const text = openText(first.path) ?? await window.api.readTextFile(first.path)
        if (!current()) return
        const lines = text.split(/\r?\n/).slice(first.line - 1, first.line + 49)
        inline(pos.lineNumber, label(first.path) + ' · ' + first.line + ' ↗',
          lines.map((line, i) => (first.line + i) + '  ' + line).join('\n'), first)
      } catch {
        if (current()) inline(pos.lineNumber, '无法读取定义文件')
      }
    } else {
      codeHits.value = targets.map(t => ({ ...t, name: label(t.path), excerpt: t.symbol }))
      if (action !== 'documentSymbol') void sourceLines(codeHits.value)
      picker.value = action === 'documentSymbol' ? 'symbols' : action === 'references' ? 'references' : 'definitions'
    }
  }

  const disposables = commands.map(([action, label], i) => editor.addAction({
    id: 'hivelogic.' + action, label, precondition: 'editorLangId == python',
    contextMenuGroupId: 'navigation', contextMenuOrder: i,
    run: () => run(action)
  }))
  const runner = (action: NavigationAction) => { void run(action) }
  navigationRunners.push(runner)
  disposables.push(editor.onDidFocusEditorText(() => {
    const index = navigationRunners.indexOf(runner)
    if (index >= 0) navigationRunners.push(...navigationRunners.splice(index, 1))
  }))
  const link = editor.createDecorationsCollection()
  let hover: monaco.Position | null = null
  let token = ''
  const mac = /Mac/.test(navigator.platform)
  function highlight(enabled: boolean) {
    if (!enabled && !token) return
    const pos = hover
    const model = editor.getModel()
    const word = enabled && pos && model?.getWordAtPosition(pos)
    const key = word && pos ? [pos.lineNumber, word.startColumn, word.endColumn].join('/') : ''
    if (key === token) return
    token = key
    link.clear()
    if (!pos || !word || !model) return
    const doc = languageDocument(model)
    if (!doc) { token = ''; return }
    void doc.query({ kind: 'definition', position: { line: pos.lineNumber - 1, character: word.startColumn - 1 } })
      .then(result => {
        if (token === key && doc.valid() && result && 'targets' in result && result.targets.length) {
          link.set([{ range: new monaco.Range(pos.lineNumber, word.startColumn, pos.lineNumber, word.endColumn),
            options: { inlineClassName: 'python-definition-link' } }])
        }
      })
  }
  function clearHover() { hover = null; highlight(false) }
  function modifier(e: KeyboardEvent) { highlight(mac ? e.metaKey : e.ctrlKey) }
  window.addEventListener('keydown', modifier)
  window.addEventListener('keyup', modifier)
  window.addEventListener('blur', clearHover)
  disposables.push(editor.onMouseMove(({ target, event }) => {
    hover = target.type === monaco.editor.MouseTargetType.CONTENT_TEXT ? target.position : null
    highlight(mac ? event.metaKey : event.ctrlKey)
  }), editor.onMouseLeave(clearHover), editor.onDidChangeModel(clearHover),
  editor.onDidChangeModelContent(clearHover), editor.onMouseDown(({ event, target }) => {
    if (!event.leftButton || !(/Mac/.test(navigator.platform) ? event.metaKey : event.ctrlKey) ||
        target.type !== monaco.editor.MouseTargetType.CONTENT_TEXT || !target.position ||
        !editor.getModel()?.getWordAtPosition(target.position)) return
    event.preventDefault()
    editor.focus()
    clearHover()
    void run(event.altKey ? 'peek' : 'definition', target.position)
  }), editor.onKeyDown(e => {
    if (zone && e.keyCode === monaco.KeyCode.Escape) { e.preventDefault(); e.stopPropagation(); close() }
  }), editor.onDidChangeModelContent(close), editor.onDidChangeModel(close))
  return () => {
    window.removeEventListener('keydown', modifier)
    window.removeEventListener('keyup', modifier)
    window.removeEventListener('blur', clearHover)
    const index = navigationRunners.indexOf(runner)
    if (index >= 0) navigationRunners.splice(index, 1)
    clearHover()
    close()
    disposables.forEach(item => item.dispose())
  }
}

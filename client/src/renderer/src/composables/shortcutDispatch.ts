import { picker } from '../stores/editorNavigation'
import { saveAll, saveFile } from '../stores/editorDocuments'
import { workspaceStore } from '../stores/workspace'
import { recordingShortcut, shortcutMatches, type ShortcutId } from '../stores/shortcuts'
import { changeEditorLayout } from './editorLayout'
import { nextProblem } from '../stores/problems'
import { goToProblem } from './problemNavigation'
import { runEditorNavigation } from '../python/navigation'

function dialogOpen(): boolean {
  return !!document.querySelector('dialog[open]')
}

function editorFocused(): boolean {
  return !!document.activeElement?.closest('.monaco-editor')
}

function run(id: ShortcutId): boolean {
  switch (id) {
    case 'save':
      saveFile(workspaceStore.state.activeEditorPath)
      return true
    case 'saveAll':
      saveAll()
      return true
    case 'quickOpen':
      picker.value = 'files'
      return true
    case 'workspaceSearch':
      picker.value = 'text'
      return true
    case 'navBack':
      workspaceStore.go('back')
      return true
    case 'navForward':
      workspaceStore.go('forward')
      return true
    case 'toggleEditorExpand':
      void changeEditorLayout()
      return true
    case 'nextProblem': {
      const problem = nextProblem(false)
      if (!problem) return false
      goToProblem(problem)
      return true
    }
    case 'prevProblem': {
      const problem = nextProblem(true)
      if (!problem) return false
      goToProblem(problem)
      return true
    }
    case 'gotoDefinition':
    case 'peekDefinition':
    case 'findReferences':
    case 'documentSymbols':
      if (!editorFocused()) return false
      runEditorNavigation(
        id === 'gotoDefinition' ? 'definition' :
        id === 'peekDefinition' ? 'peek' :
        id === 'findReferences' ? 'references' : 'documentSymbol'
      )
      return true
  }
}

const ORDER: ShortcutId[] = [
  'saveAll',
  'save',
  'quickOpen',
  'workspaceSearch',
  'navBack',
  'navForward',
  'toggleEditorExpand',
  'prevProblem',
  'nextProblem',
  'gotoDefinition',
  'peekDefinition',
  'findReferences',
  'documentSymbols'
]

export function dispatchShortcut(event: KeyboardEvent): void {
  if (!workspaceStore.state.current || event.isComposing || event.repeat) return
  if (recordingShortcut.value) return
  if (event.getModifierState?.('AltGraph')) return

  const pickerOpen = !!picker.value
  if (!pickerOpen && dialogOpen()) return

  for (const id of ORDER) {
    if (!shortcutMatches(id, event)) continue
    if (pickerOpen && id !== 'quickOpen' && id !== 'workspaceSearch') continue
    if ((id === 'navBack' || id === 'navForward') && isMacOptionArrow(event)) continue
    if (!run(id)) continue
    event.preventDefault()
    event.stopImmediatePropagation()
    return
  }
}

function isMacOptionArrow(event: KeyboardEvent): boolean {
  return /Mac/.test(navigator.platform) && event.altKey && ['ArrowLeft', 'ArrowRight'].includes(event.code)
}

export function installShortcutDispatch(): () => void {
  window.addEventListener('keydown', dispatchShortcut, true)
  return () => window.removeEventListener('keydown', dispatchShortcut, true)
}

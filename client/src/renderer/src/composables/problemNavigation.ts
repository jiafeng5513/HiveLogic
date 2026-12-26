import { workspaceStore } from '../stores/workspace'
import { layoutStore } from '../stores/layout'
import { ideDockStore } from '../stores/ideDock'
import { nextProblem, selectedProblem } from '../stores/problems'
import type { Problem } from '../../../shared/language'

export function showProblems() {
  layoutStore.ensureRightOpen()
  ideDockStore.openBuiltin('problems')
}

export function goToProblem(p: Problem) {
  selectedProblem.value = p
  workspaceStore.navigate({ path: p.path, line: p.line, column: p.column,
    length: p.line === p.endLine ? p.endColumn - p.column : 0 })
}

export function problemShortcut(event: KeyboardEvent) {
  if (event.key !== 'F8' || event.ctrlKey || event.altKey || event.metaKey || event.isComposing ||
      document.querySelector('dialog[open]')) return
  const p = nextProblem(event.shiftKey)
  if (!p) return
  event.preventDefault()
  event.stopPropagation()
  goToProblem(p)
}

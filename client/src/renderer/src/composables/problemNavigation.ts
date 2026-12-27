import { workspaceStore } from '../stores/workspace'
import { layoutStore } from '../stores/layout'
import { ideDockStore } from '../stores/ideDock'
import { selectedProblem } from '../stores/problems'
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

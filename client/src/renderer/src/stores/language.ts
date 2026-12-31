import { byFile, selectedProblem } from './problems'
import { checkLevels, type CheckLevel } from '../../../shared/language'
import { shallowRef, shallowReactive, watch } from 'vue'
import type { editor } from 'monaco-editor'
import type { LanguageOperation, LanguageStatus } from '../../../shared/language'

export const languageStatus = shallowRef<LanguageStatus>()
export const paths = shallowReactive(new Map<editor.ITextModel, string>())
const revisions = new Map<string, number>()
const published = new Map<string, number>()
export function diagnosticsCurrent(path: string) {
  return published.has(path) && published.get(path) === revisions.get(path)
}
let revision = 0
export const checkLevel = shallowRef<CheckLevel>('basic')
export function invalidateLanguageQueries() { revision++ }
export function installDiagnostics() {
  const saved = localStorage.getItem('hivelogic.editor.typeCheck')
  if (saved && Object.hasOwn(checkLevels, saved)) checkLevel.value = saved as CheckLevel
  watch(checkLevel, level => {
    localStorage.setItem('hivelogic.editor.typeCheck', level)
    if (root) void send({ kind: 'configure', level })
  })
  window.api.onDiagnostics(data => {
    if (data.root !== root || revisions.get(data.path) !== data.revision) return
    if (data.revision !== undefined) published.set(data.path, data.revision)
    const selected = selectedProblem.value
    if (selected?.path === data.path) {
      selectedProblem.value = data.problems.find(p => p.line === selected.line &&
        p.column === selected.column && p.message === selected.message)
    }
    if (data.problems.length) byFile.set(data.path, data.problems)
    else byFile.delete(data.path)
  })
}
function clearProblems() {
  published.clear()
  byFile.clear()
  selectedProblem.value = undefined
}
let root = ''
let generation = 0

export function setLanguageRoot(path: string) {
  generation++
  clearProblems()
  revisions.clear()
  root = path
  languageStatus.value = undefined
  if (root) void send({ kind: 'configure', level: checkLevel.value })
  if (root) for (const [model, path] of paths) sync(path, model)
}

export function languageState(event: LanguageStatus) {
  if (root !== event.root) return
  if (event.state !== 'ready') { generation++; clearProblems() }
  languageStatus.value = event
}
export function retryLanguage() { void send({ kind: 'retry' }) }

async function send(op: LanguageOperation) {
  const current = generation
  try {
    const response = await window.api.language(root, op)
    return current === generation ? response : null
  } catch (error) {
    if (current === generation) languageState({ root, state: 'error', message: String(error) })
    return null
  }
}

function sync(path: string, model?: editor.ITextModel) {
  if (!root || !/\.pyi?$/i.test(path)) return
  revision++
  if (model) revisions.set(path, revision)
  else { revisions.delete(path); published.delete(path) }
  void send({ kind: 'sync', path, text: model?.getValue() ?? null, revision: revisions.get(path) })
}

export function bindLanguage(path: string, model: editor.ITextModel) {
  paths.set(model, path)
  sync(path, model)
  const listener = model.onDidChangeContent(() => sync(path, model))
  return {
    move(next: string) {
      if (next === path) return
      // didClose may not publish a final empty diagnostic list for a renamed draft.
      byFile.delete(path)
      if (selectedProblem.value?.path === path) selectedProblem.value = undefined
      sync(path)
      path = next
      paths.set(model, next)
      sync(path, model)
    },
    dispose() {
      listener.dispose()
      paths.delete(model)
      sync(path)
    }
  }
}

export function languageDocument(model: editor.ITextModel) {
  const path = paths.get(model)
  if (!path || languageStatus.value?.state !== 'ready') return
  const version = model.getVersionId()
  const current = generation
  const dependencies = revision
  const valid = () => dependencies === revision && current === generation && path === paths.get(model) && model.getVersionId() === version
  return {
    valid,
    async query(op: Omit<Extract<LanguageOperation, { position: unknown }>, 'path'> |
      Omit<Extract<LanguageOperation, { kind: 'resolve' }>, 'path'>) {
      if (!valid()) return null
      const result = await send({ ...op, path })
      return valid() ? result : null
    }
  }
}

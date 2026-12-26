import { shallowRef } from 'vue'
import type { editor } from 'monaco-editor'
import type { LanguageOperation, LanguageStatus } from '../../../shared/language'

export const languageStatus = shallowRef<LanguageStatus>()
const paths = new Map<editor.ITextModel, string>()
let root = ''
let generation = 0

export function setLanguageRoot(path: string) {
  generation++
  root = path
  languageStatus.value = undefined
  if (root) for (const [model, path] of paths) sync(path, model)
}

export function languageState(event: LanguageStatus) {
  if (root !== event.root) return
  if (event.state !== 'ready') generation++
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
  if (root && /\.pyi?$/i.test(path)) void send({ kind: 'sync', path, text: model?.getValue() ?? null })
}

export function bindLanguage(path: string, model: editor.ITextModel) {
  paths.set(model, path)
  sync(path, model)
  const listener = model.onDidChangeContent(() => sync(path, model))
  return {
    move(next: string) {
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
  const valid = () => current === generation && path === paths.get(model) && model.getVersionId() === version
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

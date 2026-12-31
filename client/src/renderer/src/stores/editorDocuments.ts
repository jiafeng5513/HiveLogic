import { reactive, shallowReactive, watch } from 'vue'
import { bindLanguage } from './language'
import type { editor } from 'monaco-editor'

export const modes = {
  off: '关闭', delay: '延迟后保存', editor: '编辑器失去焦点时保存', window: '窗口失去焦点时保存'
}
const key = 'hivelogic.editor.save'
export const saveSettings = reactive<{ mode: keyof typeof modes; delay: number }>({ mode: 'off', delay: 1500 })
export function setDelay(value: number) {
  saveSettings.delay = Number.isFinite(value) ? Math.max(100, Math.min(60000, Math.round(value))) : 1500
}

interface Document {
  path: string
  model: editor.ITextModel
  disk: string
  saved: string
  timer?: number
}
const documents = new Map<string, Document>()
export const previewTabs = shallowReactive(new Set<string>())
export function documentSnapshot(path: string) {
  const doc = documents.get(id(path))
  return doc && { model: doc.model, disk: doc.disk, modified: modified(path) }
}
export function openText(path: string) {
  return documents.get(id(path))?.model.getValue()
}
const dirty = shallowReactive(new Set<string>())
const id = (path: string) => path.replaceAll('\\', '/')
export const modified = (path: string) => dirty.has(id(path))
export const hasChanges = () => dirty.size > 0
const changed = (doc: Document) => dirty.has(id(doc.path))
const pending = () => [...documents.values()].filter(changed)
const listeners = new Set<(path: string) => void>()
export function onEditorSave(callback: (path: string) => void) {
  listeners.add(callback)
  return () => { listeners.delete(callback) }
}

function stop(doc: Document) {
  window.clearTimeout(doc.timer)
  doc.timer = undefined
}

function schedule(doc: Document) {
  stop(doc)
  if (saveSettings.mode === 'delay' && changed(doc)) {
    doc.timer = window.setTimeout(() => save(doc), saveSettings.delay)
  }
}

// DockSurfaces owns one Monaco model per open file, even when its view is parked.
export function registerDocument(path: string, model: editor.ITextModel, disk: string) {
  let name = id(path)
  if (documents.has(name)) throw new Error('文件已打开 ' + path)
  const doc: Document = { path, model, disk, saved: model.getValue() }
  documents.set(name, doc)
  const language = bindLanguage(path, model)
  let refreshing = false
  const listener = model.onDidChangeContent(() => {
    if (refreshing) return
    if (model.getValue() === doc.saved) dirty.delete(name)
    else {
      previewTabs.delete('file:' + name)
      dirty.add(name)
    }
    schedule(doc)
  })
  return {
    move(path: string) {
      const wasDirty = dirty.delete(name)
      documents.delete(name)
      name = id(path)
      language.move(path)
      doc.path = path
      documents.set(name, doc)
      if (wasDirty) dirty.add(name)
    },
    conflicts(text: string) { return changed(doc) && text !== doc.disk && text !== model.getValue() },
    refresh(text: string) {
      if (changed(doc) || text === doc.disk) return
      doc.disk = text
      refreshing = true
      try { model.setValue(text) } finally { refreshing = false }
      doc.saved = model.getValue()
      dirty.delete(name)
      stop(doc)
    },
    blur() {
      // Allow a closing view to unregister before acting on blur.
      queueMicrotask(() => {
        if (saveSettings.mode === 'editor' && documents.get(name) === doc && changed(doc)) save(doc)
      })
    },
    dispose() {
      stop(doc)
      language.dispose()
      listener.dispose()
      if (documents.get(name) === doc) {
        documents.delete(name)
        dirty.delete(name)
      }
    }
  }
}

function save(doc: Document): boolean {
  stop(doc)
  if (!changed(doc)) return true
  const text = doc.model.getValue()
  // A close/unload decision must include the result of the disk write.
  let error: string | null
  try {
    const result = window.api.saveEditorFile(doc.path, text, doc.disk)
    if (result && typeof result === 'object') {
      if ('cancelled' in result) return false
      doc.model.pushStackElement()
      doc.model.pushEditOperations(null, [{ range: doc.model.getFullModelRange(), text: result.external }], () => null)
      doc.model.pushStackElement()
      stop(doc)
      doc.disk = result.external
      doc.saved = doc.model.getValue()
      dirty.delete(id(doc.path))
      return true
    }
    error = result
  } catch (cause) {
    error = String(cause)
  }
  if (error) {
    window.alert('无法保存 ' + doc.path + '\n' + error + '\n修改仍保留在编辑器中。')
    return false
  }
  doc.saved = doc.disk = text
  dirty.delete(id(doc.path))
  for (const notify of listeners) notify(doc.path)
  return true
}

export function saveFile(path: string | null) {
  const doc = path && documents.get(id(path))
  return doc ? save(doc) : true
}
export function saveAll() {
  return pending().every(save)
}

function confirm(docs: Document[], run: boolean) {
  if (!docs.length) return true
  let choice
  try {
    choice = window.api.confirmEditor(docs.map(doc => doc.path), run)
  } catch (error) {
    window.alert('无法确认保存操作，已取消。' + String(error))
    return false
  }
  if (choice === 'save') return docs.every(save)
  return choice === 'skip'
}
export function canCloseDocuments(path?: string) {
  return confirm(pending().filter(doc => !path || id(path) === id(doc.path)), false)
}
export function prepareStudy(root: string, strategy: string) {
  const base = id(root).replace(/\/$/, '') + '/'
  const files = pending().filter(doc => {
    const file = id(doc.path)
    return file === base + 'strategies/' + strategy ||
      (file.startsWith(base + 'library/') && file.endsWith('.py'))
  })
  if (!files.length) return 'disk'
  if (!confirm(files, true)) return 'cancel'
  return files.some(changed) ? 'disk' : 'saved'
}

export function installSaveSettings() {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '{}')
    if (Object.hasOwn(modes, data.mode)) saveSettings.mode = data.mode
    if (typeof data.delay === 'number') setDelay(data.delay)
  } catch { /* Invalid preferences fall back to manual save. */ }
  const unwatch = watch(saveSettings, () => {
    documents.forEach(schedule)
    localStorage.setItem(key, JSON.stringify(saveSettings))
  }, { flush: 'sync' })
  function blur() {
    if (saveSettings.mode === 'window') saveAll()
  }
  window.addEventListener('blur', blur)
  return () => {
    unwatch()
    window.removeEventListener('blur', blur)
  }
}

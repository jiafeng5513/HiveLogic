import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'

const memory = new Map()
globalThis.localStorage = {
  getItem: (key) => memory.get(key) ?? null,
  setItem: (key, value) => { memory.set(key, String(value)) },
  removeItem: (key) => { memory.delete(key) }
}
if (globalThis.navigator?.platform !== 'Win32') {
  Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Win32' } })
}

const bundle = await build({
  entryPoints: ['src/renderer/src/stores/shortcuts.ts'],
  format: 'esm',
  bundle: true,
  write: false,
  platform: 'neutral'
})
const api = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)

test('windows defaults format with Ctrl and keep search/expand distinct', () => {
  assert.equal(api.formatShortcut('workspaceSearch'), 'Ctrl+Shift+F')
  assert.equal(api.formatShortcut('toggleEditorExpand'), 'Ctrl+Alt+E 或 Ctrl+F11')
  assert.equal(api.formatShortcut('navBack'), 'Alt+←')
  assert.equal(api.conflictText('workspaceSearch'), '')
})

test('rebinding onto another command reports conflict text', () => {
  api.setShortcutBindings('quickOpen', [{ mod: true, ctrl: true, alt: false, shift: true, code: 'KeyF' }])
  assert.match(api.conflictText('quickOpen'), /工作区搜索/)
  assert.match(api.conflictText('workspaceSearch'), /快速打开/)
  api.resetShortcut('quickOpen')
  assert.equal(api.conflictText('quickOpen'), '')
})

test('rebinding onto editor find reports reserved conflict', () => {
  api.setShortcutBindings('workspaceSearch', [{ mod: true, ctrl: true, alt: false, shift: false, code: 'KeyF' }])
  assert.match(api.conflictText('workspaceSearch'), /编辑器内查找/)
  api.resetAllShortcuts()
})

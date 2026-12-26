import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { build } from 'vite'

test('manual save, undo, close and study choices, failure recovery and automatic modes', async t => {
  const dom = new JSDOM('', { url: 'https://hive.local' })
  const { window } = dom
  Object.assign(globalThis, { window, localStorage: window.localStorage })
  t.after(() => { window.close(); delete globalThis.window; delete globalThis.localStorage })
  const output = await build({
    configFile: false, logLevel: 'error', publicDir: false,
    build: { write: false, lib: { entry: 'src/renderer/src/stores/editorDocuments.ts', formats: ['es'] } }
  })
  const code = [output].flat()[0].output.find(chunk => chunk.isEntry).code
  const docs = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
  let choice = 'cancel'
  const writes = [], prompts = [], errors = [], saves = []
  let fail = false
  window.alert = message => errors.push(message)
  window.api = {
    confirmEditor(paths, run) { prompts.push({paths, run}); return choice },
    saveEditorFile(...args) {
      if (fail) return 'file changed'
      writes.push(args)
      return null
    }
  }
  function open(path) {
    let text = 'original', change
    const model = {
      getValue: () => text,
      setValue(value) { text = value; change() },
      onDidChangeContent(fn) { change = fn; return { dispose() {} } }
    }
    return { model, ...docs.registerDocument(path, model, text) }
  }
  const uninstall = docs.installSaveSettings()
  const stop = docs.onEditorSave(path => saves.push(path))
  const strategy = 'w/strategies/test.py', library = 'w/library/patterns.py', indicator = 'w/indicators/x.py'
  const a = open(strategy), b = open(library), c = open(indicator)
  a.model.setValue('draft')
  a.refresh('late read')
  assert.equal(a.model.getValue(), 'draft')
  a.model.setValue('original')
  assert.equal(docs.hasChanges(), false)
  a.model.setValue('draft')
  assert.equal(a.conflicts('external'), true)
  assert.equal(a.conflicts('original'), false)
  b.model.setValue('lib')
  c.model.setValue('indicator')
  assert.equal(docs.canCloseDocuments(), false)
  assert.deepEqual(prompts.at(-1), { paths: [strategy, library, indicator], run: false })
  assert.equal(docs.prepareStudy('w', 'test.py'), 'cancel')
  assert.deepEqual(prompts.at(-1), { paths: [strategy, library], run: true })
  choice = 'skip'
  assert.equal(docs.prepareStudy('w', 'test.py'), 'disk')
  assert.equal(docs.modified(strategy), true)
  assert.equal(docs.canCloseDocuments(strategy), true)
  assert.equal(writes.length, 0)
  choice = 'save'
  fail = true
  assert.equal(docs.canCloseDocuments(strategy), false)
  assert.equal(docs.prepareStudy('w', 'test.py'), 'cancel')
  assert.match(errors[0], /file changed/)
  assert.equal(docs.modified(strategy), true)
  fail = false
  assert.equal(docs.prepareStudy('w', 'test.py'), 'saved')
  assert.deepEqual(saves, [strategy, library])
  assert.equal(docs.modified(indicator), true)
  assert.ok(docs.saveAll())
  assert.deepEqual(writes.at(-1), [indicator, 'indicator', 'original'])
  assert.equal(docs.hasChanges(), false)
  c.model.setValue('next')
  docs.saveSettings.mode = 'editor'
  c.blur()
  await Promise.resolve()
  assert.deepEqual(writes.at(-1), [indicator, 'next', 'indicator'])
  docs.saveSettings.mode = 'window'
  a.model.setValue('background')
  window.dispatchEvent(new window.Event('blur'))
  assert.equal(docs.hasChanges(), false)
  docs.setDelay(100)
  docs.saveSettings.mode = 'delay'
  b.model.setValue('one')
  b.model.setValue('two')
  c.model.setValue('closed')
  c.dispose()
  await new Promise(resolve => setTimeout(resolve, 170))
  assert.deepEqual(writes.at(-1), [library, 'two', 'lib'])
  assert.equal(writes.length, 6)
  b.model.setValue('manual again')
  docs.saveSettings.mode = 'off'
  await new Promise(resolve => setTimeout(resolve, 170))
  assert.equal(writes.length, 6)
  assert.equal(docs.canCloseDocuments(), true)
  assert.equal(writes.length, 7)
  a.dispose(); b.dispose(); stop(); uninstall()
})

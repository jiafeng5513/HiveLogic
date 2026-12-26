import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'

const bundle = await build({ entryPoints: ['src/renderer/src/utils/editorSearch.ts'],
  format: 'esm', bundle: true, write: false })
const { searchableFiles, quickFiles, searchText } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const files = searchableFiles(['library', 'strategies', '.hivelogic'].map(name => ({
  name, kind: 'dir', path: name, children: [{ kind: 'file', name: 'test.py', path: name + '/test.py' }]
})))

test('quick open disambiguates folders and accepts partial filenames', () => {
  assert.equal(files.length, 2)
  assert.deepEqual(quickFiles(files, 'tsPy'), files)
  assert.deepEqual(quickFiles(files, 'STR test'), [files[1]])
  assert.deepEqual(quickFiles(files, 'other'), [])
})

test('literal text matches include unsaved buffers, UTF-16 columns, CRLF and cancellation', async () => {
  const reads = []
  const read = async path => { reads.push(path); return '😃ctx.[ CTX.[' }
  const buffer = path => path.startsWith('library') ? 'first\r\n ctx.[' : undefined
  const result = await searchText(files, 'ctx.[', read, buffer, () => false)
  assert.deepEqual(reads, ['strategies/test.py'])
  assert.deepEqual(result.hits.map(h => [h.line, h.column, h.length]), [[2,2,5], [1,3,5], [1,9,5]])
  assert.equal((await searchText(files, 'ctx', read, buffer, () => false, 1)).hits.length, 1)
  let cancelled = false
  const stale = await searchText(files, 'ctx', async () => { cancelled = true; return 'ctx' },
    () => undefined, () => cancelled)
  assert.deepEqual(stale.hits, [])
})

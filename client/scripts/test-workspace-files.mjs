import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, symlinkSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

test('nested workspace actions, root protection, collisions and trash failure', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hl-files-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  await build({entryPoints: ['src/main/workspaceFiles.ts','src/main/createScript.ts'],
    platform: 'node', format: 'esm', bundle: true, outdir: root, outExtension: {'.js': '.mjs'}})
  const { applyFileAction, listPyFilesInDir } = await import(pathToFileURL(join(root,'workspaceFiles.mjs')))
  const { createScript } = await import(pathToFileURL(join(root,'createScript.mjs')))
  const shell = { async trashItem() { throw Error('trash unavailable') } }
  const act = (op, path, target) => applyFileAction(root, {op, path, target}, shell)
  const dir = join(root,'indicators')
  mkdirSync(dir)
  await act('folder','indicators/A')
  createScript(root, 'indicators', 'demo.py', 'original', 'A')
  await act('copy','indicators/A','indicators/B')
  assert.deepEqual(listPyFilesInDir(dir).map(f => f.name), ['A/demo.py', 'B/demo.py'])
  await act('file','indicators/A/notes.txt')
  await act('move','indicators/A/notes.txt','indicators/B/notes.txt')
  for (const op of ['copy','move']) {
    await assert.rejects(act(op,'indicators/B/notes.txt','indicators/A/demo.py'))
    await assert.rejects(act(op,'indicators/B','indicators/B/sub'))
    await assert.rejects(act(op,'indicators/B','strategies/B'))
  }
  for (const path of ['indicators','research','library','strategies','../bad','indicators/../x','indicators/.git/config'])
    await assert.rejects(act('trash',path), /目录|无效/)
  await assert.rejects(act('trash','indicators/A/demo.py'), /trash unavailable/)
  assert.equal(readFileSync(join(dir,'A/demo.py'),'utf8'), 'original')
  symlinkSync(root, join(dir,'link'), 'junction')
  await assert.rejects(act('file','indicators/link/x'), /符号链接/)
  assert.throws(() => createScript(root,'indicators','x.py','', 'link'), /符号链接/)
  assert.equal(listPyFilesInDir(dir).length, 2)
})

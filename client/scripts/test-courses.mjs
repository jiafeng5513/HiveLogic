import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'

async function load(entry) {
  const result = await build({ entryPoints: [entry], platform: 'node', format: 'esm', bundle: true, write: false })
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'))
}
const { addCourse, catalogue, readLesson, readCourseDirectory, removeCourse } = await load('src/main/courses.ts')
const { renderMarkdown } = await load('src/renderer/src/utils/markdown.ts')
const templates = resolve('../courses')
const id = 'candlestick-basics'

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'hive-books-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('two independent books, separate question and answer, local reload and removal', async t => {
  const dir = await temp(t)
  const a = join(dir, 'A'), b = join(dir, 'B')
  assert.equal((await catalogue(templates, a)).installed.length, 0)
  await addCourse(templates, a, id)
  await addCourse(templates, b, id)
  const lesson = await readLesson(a, id, 'hammer')
  const [down, up, after] = lesson.blocks.filter(b => b.kind === 'chart').map(b => b.chart)
  assert.deepEqual(down.bars.at(-1), up.bars.at(-1))
  assert.deepEqual(after.bars.slice(0, -3), down.bars)
  assert.equal(after.marker.time, down.bars.at(-1).time)
  const chapter = join(a, id, lesson.chapter.file)
  await writeFile(chapter, 'changed')
  await assert.rejects(addCourse(templates, a, id), /未覆盖/)
  assert.equal((await readLesson(a, id, 'hammer')).blocks[0].text, 'changed')
  await assert.rejects(removeCourse(templates, templates, id, () => assert.fail('must not trash source')), /内置/)
  assert.equal((await readCourseDirectory(join(a, id), 'hammer')).blocks[0].text, 'changed')
  const removed = []
  await removeCourse(templates, a, id, async path => { removed.push(path) })
  assert.deepEqual(removed, [join(a, id)])
  for (const base of [b, templates]) assert.deepEqual(await readLesson(base, id, 'hammer'), lesson)
  assert.deepEqual(await readdir(a), [id])
})

test('minimal manifest, duplicate chapter, invalid path, broken chart and atomic cleanup', async t => {
  const dir = await temp(t)
  const root = join(dir, 'tiny'), local = join(dir, 'local')
  await mkdir(root)
  const chapter = { id: 'one', title: '第一章', file: 'one.md' }
  const save = chapters => writeFile(join(root, 'course.json'), JSON.stringify({ id: 'tiny', title: 'ABC', version: '1', chapters }))
  await save([chapter])
  await writeFile(join(root, 'one.md'), '# Hello')
  assert.equal((await readLesson(dir, 'tiny')).blocks[0].text, '# Hello')
  await save([chapter, chapter])
  await assert.rejects(readLesson(dir, 'tiny'), /重复/)
  await assert.rejects(readLesson(dir, '..'))
  await save([chapter])
  const fence = '\x60\x60\x60'
  const md = ref => ['before', fence + 'hivelogic-chart', ref, fence, 'after'].join('\n')
  for (const ref of ['../../escape.json', '/abs.json', 'https://example.org/x.json', 'C:\\x.json', 'missing.json', 'x.py']) {
    await writeFile(join(root, 'one.md'), md(ref))
    const { blocks } = await readLesson(dir, 'tiny')
    assert.deepEqual(blocks.map(b => b.kind), ['markdown', 'error', 'markdown'])
  }
  await writeFile(join(root, 'one.md'), md('plot.json'))
  await writeFile(join(root, 'plot.json'), JSON.stringify({ title: 'X', timeframe: '1h', source: 'simulated', data: 'bars.json' }))
  const bar = { time: 42, open: 1, close: 2, high: 2, low: 1 }
  for (const rows of [[], [bar, bar], [bar, {...bar, time: 1}], [{...bar, high: 0}], [{...bar, low: null}]]) {
    await writeFile(join(root, 'bars.json'), JSON.stringify(rows))
    assert.equal((await readLesson(dir, 'tiny')).blocks[1].kind, 'error')
  }
  await assert.rejects(addCourse(dir, local, 'tiny'))
  assert.deepEqual(await readdir(local), [])
  await writeFile(join(root, 'one.md'), [fence + 'python', md('plot.json'), fence].join('\n'))
  assert.ok((await readLesson(dir, 'tiny')).blocks.every(b => b.kind === 'markdown'))
})

test('reject linked resources and linked course directories', async t => {
  const dir = await temp(t)
  const base = join(dir, 'local')
  await addCourse(templates, base, id)
  const root = join(base, id)
  await symlink(join(templates, id, 'chapters'), join(root, 'outside'), 'junction')
  const manifest = JSON.parse(await readFile(join(root, 'course.json'), 'utf8'))
  manifest.chapters[0].file = 'outside/candle.md'
  await writeFile(join(root, 'course.json'), JSON.stringify(manifest))
  assert.equal((await readLesson(base, id)).blocks[0].kind, 'error')
  await symlink(templates, join(dir, 'linked'), 'junction')
  await assert.rejects(removeCourse(templates, join(dir, 'linked'), id, () => assert.fail('must not trash template')), /链接/)
})

test('lesson markdown escapes raw HTML and disables external links', () => {
  const html = renderMarkdown('<script>alert(1)</script>\n![photo](https://example.org/img)\n[go](https://example.org)', { links: false })
  assert.doesNotMatch(html, /<(script|img|a)\b/)
  assert.match(renderMarkdown('[go](https://example.org)'), /<a href=/)
})

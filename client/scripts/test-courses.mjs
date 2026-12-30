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
const { saveProgress, extractExample, addCourse, catalogue, readLesson, readCourseDirectory, removeCourse } = await load('src/main/courses.ts')
const { renderMarkdown } = await load('src/renderer/src/utils/markdown.ts')
const templates = resolve('../courses')
const id = 'candlestick-basics'

test('candles-reading installs beside the original and keeps independent reading progress', async t => {
  const local = await temp(t)
  const reading = 'candles-reading'
  for (const key of [id, reading]) await addCourse(templates, local, key)
  await saveProgress(local, reading, { chapter: 'harami', completed: ['candle'] })
  assert.equal((await readLesson(local, id)).course.progress, undefined)
  const { course } = await readLesson(local, reading)
  assert.equal(course.progress.chapter, 'harami')
  assert.equal(course.chapters.length, 24)
  for (const chapter of course.chapters) {
    const { blocks } = await readLesson(local, reading, chapter.id)
    assert.ok(blocks.some(b => b.kind === 'chart' && !b.reveal), chapter.id)
    assert.ok(blocks.some(b => b.kind === 'answer'), chapter.id)
    assert.ok(!blocks.some(b => b.kind === 'example'), chapter.id)
  }
  await assert.rejects(addCourse(templates, local, reading), /未覆盖/)
})

test('candles-reading reveals preserve only the known bars at each cutoff', async () => {
  const charts = async key => (await readLesson(templates, 'candles-reading', key)).blocks.filter(b => b.chart)
  function extendsBy(question, answer, count) {
    assert.equal(answer.reveal, true)
    assert.deepEqual(answer.chart.bars.slice(0, -count), question.chart.bars)
  }
  const [one, two, three] = await charts('review')
  assert.equal(one.chart.bars.length, 7)
  extendsBy(one, two, 4)
  extendsBy(two, three, 3)
  for (const [key, count] of [['methods', 1], ['crows', 2]]) {
    const [question, a, b] = await charts(key)
    extendsBy(question, a, count)
    extendsBy(question, b, count)
    assert.notDeepEqual(a.chart.bars.at(-1), b.chart.bars.at(-1))
  }
  const [fall, , day1, day2, day3] = (await charts('hammer')).filter(b => b.chart.history)
  extendsBy(fall, day1, 1)
  extendsBy(day1, day2, 1)
  extendsBy(day2, day3, 1)
})

test('harami and neckline exercises match the prices in the reading charts', async () => {
  const bars = async key => (await readLesson(templates, 'candles-reading', key))
    .blocks.filter(b => b.chart).map(b => b.chart.bars)
  const [bull, bear] = await bars('harami')
  for (const sample of [bull, bear]) {
    const [a, b] = sample.slice(-2)
    assert.ok(Math.min(b.open, b.close) > Math.min(a.open, a.close))
    assert.ok(Math.max(b.open, b.close) < Math.max(a.open, a.close))
    assert.ok(b.high > a.high || b.low < a.low)
  }
  const [, top, , bottom] = await bars('peaks')
  for (const [sample, field, expected] of [[top, 'low', 103.5], [bottom, 'high', 106.5]]) {
    const first = sample[6][field], second = sample[10][field]
    assert.equal(sample.length, 14)
    assert.equal(second + (second - first) * 3 / 4, expected)
  }
})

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
  assert.equal(after.markers[0].time, down.bars.at(-1).time)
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

test('progress follows IDs across revisions and stays local after removal or reset', async t => {
  const dir = await temp(t)
  const a = join(dir, 'A', 'courses'), b = join(dir, 'B', 'courses')
  for (const base of [a, b]) await addCourse(templates, base, id)
  const file = join(a, id, 'course.json')
  const book = JSON.parse(await readFile(file, 'utf8'))
  await saveProgress(a, id, { chapter: 'hammer', section: '参考资料', completed: ['candle', 'candle', 'gone'] })
  assert.equal((await readLesson(b, id)).course.progress, undefined)
  // Simulate the original two-chapter edition, then delete the saved chapter.
  book.chapters = book.chapters.filter(ch => ['candle', 'hammer'].includes(ch.id)).reverse()
  book.version = '2'
  await writeFile(file, JSON.stringify(book))
  assert.deepEqual((await readLesson(a, id)).course.progress,
    { chapter: 'hammer', completed: ['candle'], section: '参考资料', version: '2' })
  book.chapters.shift()
  await writeFile(file, JSON.stringify(book))
  assert.deepEqual((await catalogue(templates, a)).installed[0].progress,
    { chapter: 'candle', completed: ['candle'], section: '', version: '2' })
  await removeCourse(templates, a, id, path => rm(path, { recursive: true }))
  await addCourse(templates, a, id)
  assert.equal((await readLesson(a, id)).chapter.id, 'hammer')
  await saveProgress(a, id)
  assert.equal((await readLesson(a, id)).course.progress, undefined)
})

test('example extraction checks source, path, file conflicts and ownership', async t => {
  const dir = await temp(t), local = join(dir, 'courses'), indicators = join(dir, 'indicators')
  await mkdir(indicators)
  await addCourse(templates, local, id)
  const sample = (await readLesson(local, id, 'hammer')).blocks.find(b => b.kind === 'example')
  const copy = (name, source = sample.source) => extractExample(local, id, 'hammer', sample.file, name, source)
  for (const bad of ['../bad.py', 'NUL.py', 'code.py.exe']) await assert.rejects(copy(bad))
  await assert.rejects(copy('mine.py', 'stale'), /变化/)
  assert.deepEqual(await readdir(indicators), [])
  await copy('mine.py')
  const mine = join(indicators, 'mine.py')
  assert.equal(await readFile(mine, 'utf8'), sample.source)
  await writeFile(mine, '# personal')
  await assert.rejects(copy('mine.py'), /已存在/)
  await saveProgress(local, id)
  await removeCourse(templates, local, id, path => rm(path, { recursive: true }))
  assert.equal(await readFile(mine, 'utf8'), '# personal')
})

test('historical questions stop before reveal and require provenance and valid ranges', async t => {
  const dir = await temp(t), local = join(dir, 'courses')
  await addCourse(templates, local, id)
  const historical = async () => (await readLesson(local, id, 'hammer')).blocks.filter(b => b.chart?.history)
  const [fall, rise, outcome] = await historical()
  assert.deepEqual([fall.reveal, rise.reveal, outcome.reveal], [false, false, true])
  assert.deepEqual(outcome.chart.bars.slice(0, -3), fall.chart.bars)
  for (const { chart } of [fall, rise]) {
    assert.equal(chart.markers.length, 0)
    assert.equal(chart.bars.at(-1).time, chart.view.end)
    assert.equal(chart.history.license, 'CC0 1.0')
  }
  const file = join(local, id, 'charts', 'fall.json')
  const spec = JSON.parse(await readFile(file, 'utf8'))
  for (const change of [{ timezone: 'unknown' }, { license: '' }, { view: { start: -1, end: 2 } }, { markers: [{ time: 1 }] }]) {
    await writeFile(file, JSON.stringify({ ...spec, ...change }))
    assert.equal((await historical()).length, 2)
  }
})

test('one data file supports independent question and reference charts after relocation', async t => {
  const dir = await temp(t), local = join(dir, 'courses')
  await addCourse(templates, local, id)
  const root = join(local, id)
  const first = await readCourseDirectory(root)
  const original = first.blocks.find(b => b.chart).chart
  const ref = { title: '解答', source: 'simulated', timeframe: '1h', data: '../data/down.json',
    markers: [{ time: original.bars[3].time, label: '观察点' }] }
  await writeFile(join(root, 'charts', 'answer.json'), JSON.stringify(ref))
  const fence = '\x60\x60\x60'
  const chapter = join(root, first.chapter.file)
  await writeFile(chapter, [await readFile(chapter, 'utf8'), fence + 'hivelogic-reveal',
    '../charts/answer.json', fence].join('\n'))
  const [question, answer] = (await readCourseDirectory(root)).blocks.filter(b => b.chart)
  assert.deepEqual(answer.chart.bars, question.chart.bars)
  assert.equal(answer.reveal, true)
  assert.deepEqual(answer.chart.markers, ref.markers)
  assert.deepEqual(question.chart.markers, [])
})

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
  const local = join(await temp(t), 'courses')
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

const structure = 'price-structure'
async function structureCharts(key) {
  const lesson = await readLesson(templates, structure, key)
  return lesson.blocks.filter(b => b.kind === 'chart').map(b => b.chart.bars)
}

test('price-structure has independent progress and each chapter has a chart and an answer', async t => {
  const local = join(await temp(t), 'courses')
  for (const key of [id, 'candles-reading', structure]) await addCourse(templates, local, key)
  const { course } = await readLesson(local, structure)
  assert.equal(course.chapters.length, 18)
  const referenceCounts = { channel: 1, double: 1, triple: 1, shoulders: 1, neckline: 1, consolidation: 2, evidence: 1 }
  for (const chapter of course.chapters) {
    const { blocks } = await readLesson(local, structure, chapter.id)
    assert.equal(blocks.filter(b => b.kind === 'image').length, referenceCounts[chapter.id] ?? 0, chapter.id)
    assert.ok(blocks.some(b => b.kind === 'chart' && !b.reveal), chapter.id)
    assert.ok(blocks.some(b => b.kind === 'answer'), chapter.id)
    assert.ok(!blocks.some(b => b.kind === 'error' || b.kind === 'example'), chapter.id)
  }
  await saveProgress(local, structure, { chapter: 'neckline', completed: ['shoulders'] })
  assert.equal((await readLesson(local, structure)).course.progress.chapter, 'neckline')
  for (const key of [id, 'candles-reading']) assert.equal((await readLesson(local, key)).course.progress, undefined)
})

test('short and long swing highs follow the strict neighbour rule in both chapters', async () => {
  const [before, rows] = await structureCharts('swings')
  const [same, extended] = await structureCharts('trend')
  assert.deepEqual(before, rows.slice(0, 6))
  assert.deepEqual(rows, same)
  assert.deepEqual(rows, extended.slice(0, -1))
  const pivots = (bars, field, n) => bars.flatMap((bar, i) => {
    if (i < n || i + n >= bars.length) return []
    const neighbours = [...bars.slice(i - n, i), ...bars.slice(i + 1, i + n + 1)]
    return neighbours.every(b => field === 'high' ? b.high < bar.high : b.low > bar.low)
      ? [[i, bar[field]]] : []
  })
  assert.deepEqual(pivots(before, 'high', 1), [[2, 108]])
  assert.deepEqual(pivots(rows, 'high', 1), [[2, 108], [5, 115], [7, 113]])
  assert.deepEqual(pivots(rows, 'high', 2), [[5, 115]])
  assert.deepEqual(pivots(rows, 'low', 1), [[3, 101], [6, 106]])
  assert.deepEqual(pivots(extended, 'low', 1), [[3, 101], [6, 106], [9, 102]])
})

test('offline reference images load and B16 readings use only the seven visible bars', async () => {
  for (const key of ['neckline', 'evidence']) {
    const { blocks } = await readLesson(templates, structure, key)
    const image = blocks.findIndex(b => b.kind === 'image')
    assert.ok(image > 0)
    assert.match(blocks[image].src, /^data:image\/png;base64,iVBOR/)
    assert.equal(blocks.slice(0, image).filter(b => b.reveal).length, key === 'neckline' ? 2 : 0)
  }
  const [bars, extended] = await structureCharts('evidence')
  assert.equal(bars.length, 7)
  assert.deepEqual(bars, extended.slice(0, 7))
  const text = await readFile(join(templates, structure, 'chapters/evidence.md'), 'utf8')
  const changes = bars.map((b, i) => b.close - (bars[i - 1]?.close ?? bars[0].open))
  let fast = bars[0].open, slow = fast, signal = 0
  for (const [i, { close }] of bars.entries()) {
    fast = (2 * close + fast) / 3
    slow = (2 * close + 3 * slow) / 5
    const macd = fast - slow
    signal = (2 * macd + signal) / 3
    if (i < 2) continue
    const window = bars.slice(i - 2, i + 1)
    const low = Math.min(...window.map(b => b.low)), high = Math.max(...window.map(b => b.high))
    const k = 100 * (close - low) / (high - low)
    const delta = changes.slice(i - 2, i + 1)
    const gain = delta.reduce((sum, n) => sum + Math.max(0, n), 0)
    const rsi = 100 * gain / delta.reduce((sum, n) => sum + Math.abs(n), 0)
    const row = [`0${i}`, close, Number(rsi.toFixed(1)), k.toFixed(1), macd.toFixed(2), signal.toFixed(2)]
    assert.ok(text.includes('| ' + row.join(' | ') + ' |'), row.join(', '))
  }
})

test('levels, shifted four-hour groups and journal use only the announced observations', async () => {
  const [before, after] = await structureCharts('levels')
  assert.equal(before.length, 7)
  assert.deepEqual(before, after.slice(0, -1))
  const [partial, hours, aligned, shifted] = await structureCharts('timeframe')
  assert.deepEqual(partial, hours.slice(0, 7))
  for (const [offset, groups] of [aligned, shifted].entries()) {
    assert.equal(groups.length, 2)
    for (const [i, bar] of groups.entries()) {
      const start = 4 * i + offset
      const rows = hours.slice(start, start + 4)
      assert.deepEqual([bar.time, bar.open, bar.high, bar.low, bar.close], [
        rows[0].time, rows[0].open, Math.max(...rows.map(r => r.high)),
        Math.min(...rows.map(r => r.low)), rows[3].close
      ])
    }
  }
  const [first, second, final] = await structureCharts('journal')
  assert.equal(final.length, 12)
  assert.deepEqual(first, final.slice(0, 7))
  assert.deepEqual(second, final.slice(0, 9))
  assert.equal(final.slice(8, 11).filter(b => b.close > 86).length, 1)
})

test('shoulder confirmation, neckline crossing and volume variants share the intended price path', async () => {
  const [candidate, shoulder] = await structureCharts('shoulders')
  const [start, wick, close, retest, away, failed, inverse, hold] = await structureCharts('neckline')
  assert.deepEqual(candidate, shoulder.slice(0, -1))
  assert.deepEqual(start, shoulder)
  assert.deepEqual(start, wick.slice(0, -1))
  assert.deepEqual(wick, close.slice(0, -1))
  assert.deepEqual(wick, hold.slice(0, -1))
  const day = close.slice(-14)
  assert.deepEqual(day.map(r => new Date(r.time).getUTCHours()), Array.from({ length: 14 }, (_, i) => i))
  assert.deepEqual([day[2].high, day[4].low, day[6].high, day[8].low, day[10].high], [110, 100, 118, 102, 111])
  const line = t => day[4].low + (day[8].low - day[4].low) * (t - 4) / 4
  assert.ok(day[12].low < line(12) && day[12].close > line(12))
  assert.ok(day[13].close < line(13) && hold.at(-1).close > line(13))
  assert.equal(line(13) - (day[6].high - line(6)), 87.5)
  for (const path of [retest, away, failed]) assert.deepEqual(path.slice(0, -2), close)
  assert.equal(retest.at(-2).high, line(14))
  assert.ok(away.at(-2).high < line(14) && failed.at(-2).close > line(14))
  const [, ...cases] = await structureCharts('volume')
  assert.equal(cases.length, 4)
  const prices = rows => rows.map(({ time, open, high, low, close }) => [time, open, high, low, close])
  for (const [i, rows] of cases.entries()) {
    assert.deepEqual(prices(rows), prices(i < 2 ? close : inverse))
    assert.deepEqual(rows.slice(-4).map(b => b.volume), [90, 100, 110, i % 2 ? 80 : 180])
  }
})

test('research volume installs independently and extracts each standalone indicator', async t => {
  const dir = await temp(t), local = join(dir, 'courses'), indicators = join(dir, 'indicators')
  const research = 'hivelogic-research'
  await mkdir(indicators)
  await addCourse(templates, local, research)
  await addCourse(templates, local, id)
  const { course } = await readLesson(local, research)
  assert.equal(course.chapters.length, 20)
  const names = new Set()
  for (const chapter of course.chapters) {
    const { blocks } = await readLesson(local, research, chapter.id)
    assert.ok(!blocks.some(b => b.kind === 'error'), chapter.id)
    assert.ok(blocks.some(b => b.kind === 'answer'), chapter.id)
    for (const example of blocks.filter(b => b.kind === 'example')) {
      const name = example.file.split('/').at(-1)
      const extract = () => extractExample(local, research, chapter.id, example.file, name, example.source)
      if (names.has(name)) await assert.rejects(extract(), /已存在/)
      else await extract()
      names.add(name)
      assert.equal(await readFile(join(indicators, name), 'utf8'), example.source)
    }
  }
  assert.equal(names.size, 22)
  assert.deepEqual([...names].sort(), (await readdir(join(templates, research, 'examples'))).sort())
  await saveProgress(local, research, { chapter: 'audit', completed: ['signals'] })
  assert.equal((await readLesson(local, id)).course.progress, undefined)
})

test('introductory exercises use the same prices and denominators as the reader', async () => {
  const bars = async (id, chapter) => (await readLesson(templates, id, chapter)).blocks
    .filter(b => b.chart).map(b => b.chart.bars)
  const [first] = await bars('candles-reading', 'candle')
  assert.deepEqual(first.slice(-2).map(b => [b.open, b.high, b.low, b.close, b.volume]),
    [[101, 102, 97, 98, 21], [98, 100, 88, 99, 22]])
  const [[a, b]] = await bars('candles-reading', 'stars')
  const body = row => Math.abs(row.close - row.open)
  assert.equal(body(b) / (b.high - b.low), 0.25)
  assert.equal(body(b) / body(a), 0.10)
  assert.equal(body(b) / (b.high - 91), 0.10)

  const [anchors, extended] = await bars('price-structure', 'channel')
  const slope = (anchors[6].low - anchors[2].low) / 4
  assert.equal(slope, 1)
  assert.equal(anchors[2].low + 8 * slope, extended[10].low)
  const shapes = await bars('price-structure', 'consolidation')
  assert.deepEqual(shapes.slice(0, 4).map(rows => [0, 2, 4].map(i => rows[i].high - rows[i + 1].low)),
    [[20, 14, 8], [20, 17, 14], [20, 17, 14], [8, 14, 20]])
})

test('the provenance exercise identifies the full historical file, including off-screen days', async () => {
  const { blocks } = await readLesson(templates, 'hivelogic-research', 'provenance')
  const { bars, history } = blocks.find(b => b.chart).chart
  assert.equal(history.symbol, 'BTC/USD')
  assert.equal(history.license, 'CC0 1.0')
  assert.equal(bars.length, 13)
  assert.equal(bars[0].close, 11600.1)
  assert.equal(bars.at(-1).close, 8830.75)
  bars.forEach((b, i) => assert.equal(b.time, Date.UTC(2018, 0, 21 + i)))
  const shifted = await readLesson(templates, 'candles-reading', 'hammer')
  const next = shifted.blocks.find(b => b.chart?.history && b.chart.bars.length === 14)
  assert.deepEqual(next.chart.bars.slice(0, -1), bars)
  assert.equal(next.chart.bars.at(-1).close, 9174.91)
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

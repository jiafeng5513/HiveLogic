import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'

async function load(entry) {
  const result = await build({ entryPoints: [entry], platform: 'node', format: 'esm', bundle: true, write: false })
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'))
}
const { saveProgress, extractExample, addCourse, catalogue, readLesson, readCourseDirectory, removeCourse } = await load('src/main/courses.ts')
const { renderMarkdown } = await load('src/renderer/src/utils/markdown.ts')
const { exerciseSummary, exerciseRequest, startExercise, previewReveal } = await load('src/main/exercises.ts')
const { createWriter } = await load('src/renderer/src/learning/exerciseSession.ts')
const templates = resolve('../courses')
const id = 'candlestick-basics'
const { snapAnchor, translate, safeText, measurement, measurementLabelX, validShape, drawingHistory } =
  await load('src/renderer/src/learning/drawings.ts')

test('lesson snapping clamps to actual bars, compares screen distances and keeps the raw field', () => {
  const scale = { xToIndex: Math.round, priceToY: n => n ** 2, yToPrice: Math.sqrt }
  const flat = { time: 0, open: 5, high: 5, low: 5, close: 5 }
  const bar = { time: 1234567890000, open: 5, high: 9.0123456789, low: 1, close: 6 }
  const point = { x: 33, y: 10 }
  assert.equal(snapAnchor([], scale, point, 'nearest'), undefined)
  assert.deepEqual(snapAnchor([flat], scale, point, 'nearest'), { time: 0, price: 5, snap: 'open' })
  assert.equal(snapAnchor([flat, bar], scale, point, 'nearest').snap, 'low')
  for (const snap of ['open','high','low','close']) {
    assert.deepEqual(snapAnchor([flat, bar], scale, point, snap), { time: bar.time, price: bar[snap], snap })
  }
  assert.deepEqual(snapAnchor([flat, bar], scale, { x: -4, y: 10 }, 'free'), { time: 0, price: Math.sqrt(10) })
})

test('measurement captions clear the last candle on narrow charts and stay inside the plot', () => {
  for (const width of [137, 153]) {
    const x = measurementLabelX(0, 314, 258, width)
    assert.ok(x >= 0 && x + width <= 258 - 16)
  }
  assert.equal(measurementLabelX(10, 330, 50, 140), 66)
  assert.equal(measurementLabelX(10, 210, 100, 160), 50)
  assert.equal(measurementLabelX(10, 210, 120, 160), 10)
})

test('measurement and translation use bar indices across gaps, moving all points without distortion', () => {
  const bars = [0, 10, 300, 400].map(time => ({ time }))
  const index = new Map(bars.map((b,i) => [b.time, i]))
  const points = [{ time: 0, price: 0 }, { time: 300, price: 4 }]
  assert.equal(measurement(points, index), '2 根 · 价差 4')
  const moved = translate(points, bars, index, 99, 2)
  assert.deepEqual(moved, [{ time: 10, price: 2 }, { time: 400, price: 6 }])
  assert.deepEqual(translate(moved, bars, index, -99, -2), points)
  assert.equal(validShape('rectangle', points.slice().reverse()), true)
  for (const kind of ['rectangle', 'segment', 'ray']) {
    assert.equal(validShape(kind, [points[0], { time: 0, price: 2 }]), false)
  }
  assert.equal(validShape('rectangle', [{ time: 10, price: 4 }, points[1]]), false)
  assert.equal(validShape('horizontal', [{ time: 10, price: NaN }]), false)
})

test('personal drawings have independent histories, undoable clear and no redo after branching', () => {
  const a = drawingHistory(), b = drawingHistory()
  a.commit([{ id: 'one' }]); a.commit([]); a.undo()
  assert.equal(a.items[0].id, 'one')
  assert.equal(a.canRedo, true)
  a.commit([{ id: 'two' }]); a.redo()
  assert.equal(a.items[0].id, 'two')
  assert.equal(a.canRedo, false)
  assert.equal(b.canUndo, false)
  assert.equal(b.items.length, 0)
  assert.equal(safeText('10 时，回踩？'), true)
  for (const s of [' ', '<script>', 'https://example.org', 'data:text/plain,hi', 'a'.repeat(201)]) assert.equal(safeText(s), false)
})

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
    const { blocks } = await readLesson(local, reading, chapter.id, 'all')
    assert.ok(blocks.some(b => b.kind === 'chart' && !b.reveal), chapter.id)
    assert.ok(blocks.some(b => b.kind === 'answer'), chapter.id)
    assert.ok(!blocks.some(b => b.kind === 'example'), chapter.id)
  }
  await assert.rejects(addCourse(templates, local, reading), /未覆盖/)
})

test('candles-reading reveals preserve only the known bars at each cutoff', async () => {
  const charts = async key => (await readLesson(templates, 'candles-reading', key, 'all')).blocks.filter(b => b.chart)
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
  const bars = async key => (await readLesson(templates, 'candles-reading', key, 'all'))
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
  const lesson = await readLesson(templates, structure, key, 'all')
  return lesson.blocks.filter(b => b.kind === 'chart').map(b => b.chart.bars)
}

test('price-structure has independent progress and each chapter has a chart and an answer', async t => {
  const local = join(await temp(t), 'courses')
  for (const key of [id, 'candles-reading', structure]) await addCourse(templates, local, key)
  const { course } = await readLesson(local, structure)
  assert.equal(course.chapters.length, 18)
  const referenceCounts = { channel: 1, double: 1, triple: 1, shoulders: 1, neckline: 1, consolidation: 2, evidence: 1 }
  for (const chapter of course.chapters) {
    const { blocks } = await readLesson(local, structure, chapter.id, 'all')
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
    const { blocks } = await readLesson(templates, structure, key, 'all')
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
    const { blocks } = await readLesson(local, research, chapter.id, 'all')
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
  const bars = async (id, chapter) => (await readLesson(templates, id, chapter, 'all')).blocks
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
  const shifted = await readLesson(templates, 'candles-reading', 'hammer', 'all')
  const next = shifted.blocks.find(b => b.chart?.history && b.chart.bars.length === 14)
  assert.deepEqual(next.chart.bars.slice(0, -1), bars)
  assert.equal(next.chart.bars.at(-1).close, 9174.91)
})

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'hive-books-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function practice(t) {
  const root = await temp(t), local = join(root, 'courses'), book = join(local, 'book')
  await mkdir(book, { recursive: true })
  const put = (file, value) => writeFile(join(book, file), typeof value === 'string' ? value : JSON.stringify(value))
  const manifest = { id: 'book', version: '测试版 A', title: '练习', chapters: ['one','two'].map(id => ({ id, title: id, file: 'lesson.md' })) }
  const spec = { title: '图', timeframe: '1h', source: 'simulated', data: 'bars.json',
    exercise: { schema: 1, id: 'line', revision: 1, stage: 'question', tools: ['ray', 'text'] } }
  const bars = [{ time: 1, low: 3, high: 6, open: 4, close: 5 }, { time: 2, low: 4, high: 7, open: 6, close: 5 }]
  const markup = '```hivelogic-chart\nchart.json\n```\n'
  await put('course.json', manifest); await put('lesson.md', markup); await put('chart.json', spec); await put('bars.json', bars)
  async function identity(chapter = 'one') {
    const lesson = await readLesson(local, 'book', chapter)
    const ex = lesson.blocks[0].chart.exercise
    return { course: 'book', version: lesson.course.version, chapter, exercise: ex.id,
      stage: ex.stage, exerciseRevision: ex.revision, dataDigest: ex.dataDigest }
  }
  const key = await identity()
  const drawings = [{ id: 'd1', kind: 'ray', points: [{ time: 1, price: 3, snap: 'low' }, { time: 2, price: 4 }] }]
  const dir = join(root, '.hivelogic', 'learning', 'exercises')
  const file = join(dir, 'book', 'v-' + Buffer.from(key.version).toString('hex'), 'one', 'line', 'question.json')
  const read = { action: 'readExercise', key }
  const save = { action: 'saveExercise', key, expected: 0, drawings }
  return { root, local, book, put, manifest, spec, bars, markup, identity, key, drawings, dir, file, read, save,
    invoke: (op, active) => exerciseRequest(local, op, active) }
}

test('exercise stage declarations reject duplicate, missing or forward parents and unknown tools without losing the plot', async t => {
  const { put, markup, spec, local } = await practice(t)
  await put('lesson.md', markup + markup.replace('chart.json', 'test.json'))
  for (const [attrs, invalid] of [[{}, true], [{ stage: 'test', parent: 'later' }, true],
    [{ id: 'other', stage: 'test', parent: 'question' }, true], [{ stage: 'test', tools: ['other'] }, true],
    [{ stage: 'test', parent: 'question' }, false]]) {
    await put('test.json', { ...spec, exercise: { ...spec.exercise, ...attrs } })
    const chart = (await readLesson(local, 'book', 'one')).blocks[1].chart
    assert.equal(!!chart.exerciseError, invalid)
    assert.equal(chart.bars.length, 2)
  }
})

test('concurrent exercise writes reject stale revisions, draft and progress reset leave the first record intact', async t => {
  const { invoke, local, save, read, file, drawings, identity, book, root } = await practice(t)
  const results = await Promise.allSettled([invoke(save), invoke({ ...save, drawings: [] })])
  assert.equal(results[0].value.revision, 1)
  assert.match(results[1].reason.message, /其他窗口/)
  const draft = await invoke({ ...save, action: 'saveExerciseDraft', drawings: [] })
  assert.deepEqual(JSON.parse(await readFile(draft.draft)).drawings, [])
  await saveProgress(local, 'book')
  assert.deepEqual(JSON.parse(await readFile(file)).drawings, drawings)
  assert.equal((await invoke({ ...read, key: await identity('two') })).revision, 0)
  assert.equal((await (await practice(t)).invoke(read)).revision, 0)
  const source = join(root, 'templates')
  await mkdir(source)
  await removeCourse(source, local, 'book', async path => {
    assert.equal(path, book)
    await rename(path, join(source, 'book'))
  })
  await addCourse(source, local, 'book')
  assert.equal((await invoke(read)).drawings[0].points[0].price, 3)
  await invoke({ ...save, expected: 1, drawings: [] })
  assert.deepEqual(await invoke(read), { drawings: [], revision: 2 })
})

test('exercise records refuse stale or incompatible data and preserve damaged or newer files', async t => {
  const { invoke, save, read, file, put, manifest, identity, spec, bars } = await practice(t)
  await invoke(save)
  const raw = await readFile(file, 'utf8')
  await put('chart.json', { ...spec, title: '只改标题' })
  assert.equal((await invoke(read)).revision, 1)
  await put('course.json', { ...manifest, version: '测试版 a' })
  assert.equal((await invoke({ ...read, key: await identity() })).revision, 0)
  await assert.rejects(invoke(read), /重载/)
  await put('course.json', manifest)
  await put('bars.json', [{ ...bars[0], high: 8 }, bars[1]])
  await assert.rejects(invoke({ ...read, key: await identity() }), /行情已变化/)
  await assert.rejects(invoke({ ...save, expected: 1 }), /重载/)
  assert.equal(await readFile(file, 'utf8'), raw)
  await put('bars.json', bars)
  for (const bad of ['{', '{"schema":2}', raw.replace('"revision":1', '"revision":0'), 'x'.repeat(1048577)]) {
    await writeFile(file, bad)
    await assert.rejects(invoke(read))
    await assert.rejects(invoke(save))
    assert.equal(await readFile(file, 'utf8'), bad)
  }
})

test('the three 0.1.2 sample plots keep their own exercises without editing the installed copy', async t => {
  const local = join(await temp(t), 'courses'), id = 'price-structure'
  await addCourse(templates, local, id)
  const root = join(local, id)
  const manifest = JSON.parse(await readFile(join(root, 'course.json')))
  await writeFile(join(root, 'course.json'), JSON.stringify({ ...manifest, version: '0.1.2' }))
  // Recreate the pre-staging chapter layout and declarations of 0.1.2.
  for (const chapter of ['channel', 'neckline']) {
    const path = join(root, 'chapters', chapter + '.md')
    await writeFile(path, (await readFile(path, 'utf8')).replace(/^<!-- \/?reveal.*-->$/gm, ''))
  }
  for (const name of (await readdir(join(root, 'charts'))).filter(n => /^(line-|neck-)/.test(n))) {
    const path = join(root, 'charts', name)
    const data = JSON.parse(await readFile(path))
    delete data.exercise
    await writeFile(path, JSON.stringify(data))
  }
  const questions = async chapter => (await readLesson(local, id, chapter)).blocks.flatMap(b => b.chart?.exercise?.id ?? [])
  assert.deepEqual(await questions('channel'), ['support-projection'])
  assert.deepEqual(await questions('neckline'), ['neckline', 'inverse-neckline'])
  assert.equal(JSON.parse(await readFile(join(root, 'charts', 'line-two.json'))).exercise, undefined)
  const file = join(root, 'data', 'line-two.json')
  const bars = JSON.parse(await readFile(file))
  bars[0].high++
  await writeFile(file, JSON.stringify(bars))
  assert.deepEqual(await questions('channel'), [])
})

test('exercise storage checks IDs, allowed tools, available anchors, linked directories and late workspace changes', async t => {
  const { invoke, save, key, drawings, dir, root, file } = await practice(t)
  for (const override of [{ exercise: 'CON' }, { chapter: '..' }, { stage: 'A' }, { version: '../bad' }]) {
    await assert.rejects(invoke({ ...save, key: { ...key, ...override } }))
  }
  for (const override of [{ id: 'reference' }, { kind: 'segment' }, { kind: 'text', text: '<b>', points: [drawings[0].points[0]] },
    { style: { color: 'bad' } }, { points: [drawings[0].points[0], { time: 3, price: 5 }] },
    { points: [drawings[0].points[0], { time: 2, price: 7, snap: 'low' }] }]) {
    await assert.rejects(invoke({ ...save, drawings: [{ ...drawings[0], ...override }] }))
  }
  let checks = 0
  await assert.rejects(invoke(save, () => ++checks === 1), /工作区/)
  await assert.rejects(readFile(file), { code: 'ENOENT' })
  await rm(dir, { recursive: true })
  const outside = join(root, 'elsewhere')
  await mkdir(outside)
  await symlink(outside, dir, 'junction')
  await assert.rejects(invoke(save), /链接/)
  assert.deepEqual(await readdir(outside), [])
})

test('writer merges edits during a pending save, retains failed changes and ignores a late read after disposal', async () => {
  const requests = [], statuses = []
  let finish, fail = false
  const writer = createWriter({}, async op => {
    requests.push(op)
    if (op.action === 'readExercise') return { revision: 2, drawings: [] }
    if (fail) throw Error('ENOSPC')
    if (op.expected === 2) await new Promise(done => { finish = done })
    return { revision: op.expected + 1 }
  }, status => statuses.push(status), () => {})
  await writer.load()
  writer.change([1]); const first = writer.flush()
  writer.change([2]); writer.change([3]); finish()
  assert.equal(await first, true)
  assert.deepEqual(requests.slice(1).map(op => [op.expected, op.drawings]), [[2, [1]], [3, [3]]])
  assert.equal(statuses.filter(s => s.label === '已保存').length, 2)
  fail = true; writer.change([])
  assert.equal(await writer.flush(), false)
  assert.equal(writer.dirty(), true)
  assert.match(statuses.at(-1).error, /ENOSPC/)
  fail = false; assert.equal(await writer.flush(), true)
  assert.equal(writer.dirty(), false)
  const late = writer.load()
  writer.dispose()
  assert.equal(await late, false)
})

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

test('lesson markdown keeps underscores inside inline code', () => {
  const html = renderMarkdown('文件名先用 `long_shadow.py`，例如 `research_shadow.py`。也可写 _斜体_。')
  assert.match(html, /<code>long_shadow\.py<\/code>/)
  assert.match(html, /<code>research_shadow\.py<\/code>/)
  assert.match(html, /<em>斜体<\/em>/)
  assert.doesNotMatch(html, /<em>shadow/)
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
    { chapter: 'hammer', completed: ['candle'], visited: ['hammer', 'candle'], review: [], section: '参考资料', version: '2' })
  book.chapters.shift()
  await writeFile(file, JSON.stringify(book))
  assert.deepEqual((await catalogue(templates, a)).installed[0].progress,
    { chapter: 'candle', completed: ['candle'], visited: ['candle'], review: [], section: '', version: '2' })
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

async function staged(t, chapter) {
  const local = join(await temp(t), 'courses')
  await addCourse(templates, local, structure)
  const root = join(local, structure)
  const lesson = await readLesson(local, structure, chapter)
  const chart = result => result.blocks.find(b => b.chart).chart
  const key = result => {
    const ex = chart(result).exercise
    return { course: structure, chapter, version: lesson.course.version, exercise: ex.id,
      stage: ex.stage, exerciseRevision: ex.revision, dataDigest: ex.dataDigest }
  }
  const read = result => exerciseRequest(local, { action: 'readExercise', key: key(result) })
  const save = (result, expected, drawings) => exerciseRequest(local, { action: 'saveExercise', key: key(result), expected, drawings })
  const reveal = (result, target, expected = 0, allowBlank = false) =>
    exerciseRequest(local, { action: 'revealExercise', key: key(result), target, expected, allowBlank })
  const ray = [{ id: 'd1', kind: 'ray', points: [2, 6].map(i => {
    const bar = chart(lesson).bars[i]
    return { time: bar.time, price: bar.low, snap: 'low' }
  }) }]
  return { root, lesson, local, chart, key, read, save, reveal, ray }
}

test('B04 lazy reveal protects future bars, requires blank consent and retries a missing resource without refreezing', async t => {
  const { root, lesson, chart, key, read, save, reveal, ray } = await staged(t, 'channel')
  assert.equal(chart(lesson).bars.length, 9)
  assert.deepEqual(lesson.blocks.map(b => b.kind), ['markdown', 'chart', 'markdown'])
  assert.doesNotMatch(JSON.stringify(lesson), /ref-support|白点是收盘|targetTime|base64|line-test/)
  await assert.rejects(reveal(lesson, 'break', 0, true), /未声明/)
  await assert.rejects(reveal(lesson, 'test'), /空白/)
  const file = join(root, 'charts', 'line-test.json')
  await rename(file, file + '.off')
  const failed = await reveal(lesson, 'test', 0, true)
  assert.ok(failed.revealError)
  assert.deepEqual(failed.firstAttempt.drawings, [])
  await rename(file + '.off', file)
  await save(lesson, 1, ray)
  const child = await reveal(lesson, 'test', 2)
  assert.equal(chart(child).bars.length, 11)
  assert.equal(child.blocks.some(b => b.kind === 'image'), false)
  assert.deepEqual((await read(child)).drawings, [])
  const ref = await reveal(lesson, 'reference', 2)
  assert.equal(ref.reference.drawings[0].id, 'ref-support')
  assert.deepEqual(ref.firstAttempt, failed.firstAttempt)
  assert.equal(ref.revision, 2)
  assert.equal(chart(await previewReveal(root, key(lesson), 'test')).bars.length, 11)
  assert.equal((await read(lesson)).revision, 2)
  const { compareLine } = await load('src/renderer/src/learning/drawings.ts')
  assert.deepEqual(compareLine(ray[0], chart(lesson).bars, ref.reference.targetTime), { slope: 1, value: 108 })
})

test('B11 inherits only frozen drawings, isolates sibling paths and independent questions, resets atomically', async t => {
  const { local, root, lesson, chart, key, read, save, reveal, ray } = await staged(t, 'neckline')
  assert.deepEqual(lesson.blocks.filter(b => b.kind === 'entry').map(b => b.exercise), ['inverse-neckline', 'alternate'])
  assert.doesNotMatch(JSON.stringify(lesson), /白点为最后|反算与当时|同一处收破|ref-neck/)
  await save(lesson, 0, ray)
  const double = await Promise.allSettled([reveal(lesson, 'wick', 1), reveal(lesson, 'wick', 1)])
  assert.deepEqual(double.map(x => x.status).sort(), ['fulfilled', 'rejected'])
  const wick = double.find(x => x.status === 'fulfilled').value
  await save(lesson, 2, [])
  const close = await reveal(wick, 'close')
  const a = await reveal(close, 'a')
  await save(a, 0, [])
  const b = await reveal(close, 'b', 1), c = await reveal(close, 'c', 1)
  assert.deepEqual([lesson, wick, close, a, b, c].map(x => chart(x).bars.length), [17, 18, 19, 21, 21, 21])
  for (const result of [wick, close, b, c]) assert.deepEqual((await read(result)).drawings[0].points, ray[0].points)
  assert.deepEqual((await read(await reveal(close, 'a', 1))).drawings, [])
  await assert.rejects(startExercise(root, structure, 'neckline', 'neckline', 'close'), /独立练习/)
  const inverse = await startExercise(root, structure, 'neckline', 'inverse-neckline', 'question')
  assert.deepEqual((await read(inverse)).drawings, [])
  await reveal(inverse, 'solution', 0, true)
  const reset = confirm => exerciseRequest(local, { action: 'resetExercise', key: key(lesson), confirm })
  const { resetPlan } = await reset()
  assert.deepEqual(resetPlan.stages, ['a', 'close', 'question', 'wick'])
  await save(b, 0, [])
  await assert.rejects(reset(resetPlan.token), /已变化/)
  await reset((await reset()).resetPlan.token)
  assert.deepEqual(await read(lesson), { revision: 0, drawings: [] })
  assert.ok((await read(inverse)).firstAttempt)
})

test('author validation rejects leaked answers, invalid reference geometry and divergent volume', async t => {
  const { root } = await staged(t, 'channel')
  for (const [file, change, message] of [
    ['chapters/channel.md', s => s + '\n![提前](../images/channel.png)', /揭晓区域/],
    ['answers/support.json', s => s.replace('1704074400000', '1'), /锚点/],
    ['data/line-test.json', s => { const bars = JSON.parse(s); bars[0].volume = 99999; return JSON.stringify(bars) }, /前缀/]
  ]) {
    const path = join(root, file), source = await readFile(path, 'utf8')
    await writeFile(path, change(source))
    const lesson = await readCourseDirectory(root, 'channel', structure, 'all')
    assert.match(lesson.blocks.filter(b => b.kind === 'error').map(b => b.message).join(' '), message)
    await writeFile(path, source)
  }
})

test('a late reveal cannot publish blocks after leaving the chapter', async () => {
  const { promise, resolve } = Promise.withResolvers()
  const sent = Promise.withResolvers()
  const states = []
  const writer = createWriter({}, async op => {
    if (op.action === 'readExercise') return { revision: 0, drawings: [] }
    sent.resolve(op)
    return promise
  }, status => states.push(status), () => {})
  await writer.load()
  const result = writer.reveal('test', true)
  assert.equal((await sent.promise).action, 'revealExercise')
  writer.dispose()
  const before = states.length
  resolve({ revision: 1, blocks: [{ kind: 'markdown', text: 'hidden' }] })
  assert.equal(await result, undefined)
  assert.equal(states.length, before)
})

const { learningCenter, routeChapters, chapterState, checkRoutes } = await load('src/shared/learningCenter.ts')

test('trilogy progress is independent of duplicate titles, old editions, review and route choice', async t => {
  const local = join(await temp(t), 'courses')
  const center = async () => learningCenter(await catalogue(templates, local))
  const reading = 'candles-reading'
  assert.equal((await center()).total, 62)
  assert.equal((await center()).next.id, reading)
  assert.equal((await center()).recent, undefined)
  for (const [key, n] of [[id, 20], [reading, 24], [structure, 7]]) {
    await addCourse(templates, local, key)
    const { course } = await readLesson(local, key)
    await saveProgress(local, key, { chapter: course.chapters[n - 1].id, section: 'test',
      completed: course.chapters.slice(0, n).map(ch => ch.id) })
    if (key === id) assert.equal((await center()).completed, 0)
  }
  const custom = join(local, 'custom')
  await mkdir(custom)
  const original = JSON.parse(await readFile(join(local, reading, 'course.json')))
  await writeFile(join(custom, 'course.json'), JSON.stringify({ ...original, id: 'custom' }))
  await saveProgress(local, 'custom', { chapter: 'candle', completed: ['candle'] })
  const initial = await center()
  assert.equal(initial.other.length, 1)
  assert.equal(initial.recent, undefined)
  assert.deepEqual([initial.completed, initial.total, initial.partial], [31, 62, false])
  const book = initial.main[1].book
  assert.equal(initial.main[2].installed, undefined)
  assert.deepEqual(initial.main.flatMap(({ book }) => routeChapters(book, '头肩专题').map(ch => ch.id)),
    ['double', 'triple', 'shoulders', 'neckline', 'failure'])
  assert.deepEqual(routeChapters(initial.main[2].book, '编程入门').slice(0, 3).map(ch => ch.id), ['start', 'direction', 'ratio'])
  assert.throws(() => checkRoutes({ ...book, chapters: book.chapters.slice(0, 8) }), /缺少章节/)
  await saveProgress(local, structure, book.progress, { reading: true })
  const old = (await center()).recent.progress
  assert.ok(old.lastReadAt)
  await saveProgress(local, structure, undefined, { chapter: 'swings', review: true })
  const review = await center()
  assert.deepEqual(review.recent.progress, { ...old, review: ['swings'] })
  assert.equal(review.completed, 31)
  assert.equal(review.reviews.length, 1)
  await saveProgress(local, structure, { ...old, chapter: 'swings' }, { reading: true, complete: false })
  const reduced = await center()
  assert.equal(reduced.completed, 30)
  assert.equal(reduced.reviews.length, 1)
  assert.equal(chapterState(reduced.recent, book.chapters[0]), '学习中')
  await saveProgress(local, structure, undefined, { chapter: 'swings', review: false })
  assert.equal((await center()).reviews.length, 0)
  await writeFile(join(local, structure, 'course.json'), 'broken')
  const incomplete = await center()
  assert.deepEqual([incomplete.partial, incomplete.completed, incomplete.total, incomplete.finished], [true, 24, 44, false])
  assert.equal(incomplete.main[1].book, undefined)
})

test('legacy progress infers visits only, deduplicates IDs and survives changed chapter titles', async t => {
  const base = await temp(t), local = join(base, 'courses')
  await addCourse(templates, local, id)
  const dir = join(base, '.hivelogic', 'learning')
  await mkdir(dir, { recursive: true })
  const path = join(dir, id + '.json')
  await writeFile(path, JSON.stringify({ chapter: 'hammer', section: 'missing',
    completed: ['gone', 'candle', 'candle'], review: ['gone', 'hammer', 'hammer'] }))
  const manifest = join(local, id, 'course.json')
  const book = JSON.parse(await readFile(manifest))
  book.chapters[1].title = 'renamed'
  await writeFile(manifest, JSON.stringify(book))
  const lesson = await readLesson(local, id)
  assert.equal(lesson.chapter.title, 'renamed')
  assert.deepEqual(lesson.course.progress.visited, ['hammer', 'candle'])
  assert.deepEqual(lesson.course.progress.review, ['hammer'])
  assert.equal(lesson.course.progress.lastReadAt, undefined)
  await saveProgress(local, id)
  assert.equal((await readLesson(local, id)).course.progress, undefined)
})

test('exercise summaries disclose no drawings, answer or snapshot, and survive reading reset', async t => {
  const { local, root, lesson, save, reveal, ray } = await staged(t, 'channel')
  assert.deepEqual(await exerciseSummary(local, structure), [])
  await save(lesson, 0, ray)
  await reveal(lesson, 'reference', 1)
  await saveProgress(local, structure)
  const [summary] = await exerciseSummary(local, structure)
  assert.deepEqual(Object.keys(summary).sort(), ['chapter', 'compatible', 'updatedAt'])
  assert.equal(summary.chapter, 'channel')
  assert.equal(summary.compatible, true)
  const data = join(root, 'data', 'line-two.json')
  const bars = JSON.parse(await readFile(data))
  bars[0].high++
  await writeFile(data, JSON.stringify(bars))
  assert.equal((await exerciseSummary(local, structure))[0].compatible, false)
  const manifest = join(root, 'course.json')
  await writeFile(manifest, JSON.stringify({ ...JSON.parse(await readFile(manifest)), version: 'new' }))
  assert.equal((await exerciseSummary(local, structure))[0].compatible, false)
})

test('installed editions define the denominator, all-complete review and most recent chapter', async t => {
  const books = await catalogue(templates, await temp(t))
  const installed = books.available.filter(book => ['candles-reading', 'price-structure', 'hivelogic-research'].includes(book.id))
    .map((book, i) => {
      const chapters = book.chapters.slice(0, i + 2)
      return { ...book, chapters, progress: {
        chapter: chapters[0].id, completed: [...chapters.map(c => c.id), chapters[0].id],
        lastReadAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString()
      } }
    })
  const result = learningCenter({ ...books, installed })
  assert.deepEqual([result.completed, result.total, result.finished], [9, 9, true])
  assert.equal(result.next, undefined)
  assert.equal(result.recent.id, 'hivelogic-research')
})

test('all 20 interactive chapters deliver only requested stages, with independent reference geometry', async () => {
  const groups = [
    ['candles-reading', [1, 6, 9, 18, 24]],
    [structure, [1, 3, 4, 5, 6, 8, 9, 10, 11, 12, 17, 18]],
    ['hivelogic-research', [12, 13, 14]]
  ]
  for (const [course, numbers] of groups) {
    const root = join(templates, course)
    const { version, chapters } = (await readLesson(templates, course)).course
    for (const [i, chapter] of chapters.entries()) {
      const first = await readLesson(templates, course, chapter.id)
      const interactive = first.blocks.some(b => b.chart?.exercise)
      assert.equal(interactive, numbers.includes(i + 1), course + '/' + chapter.id)
      if (!interactive) continue
      assert.ok(!first.blocks.some(b => b.kind === 'answer' || b.kind === 'image' || b.reveal || b.chart?.markers.length))
      assert.doesNotMatch(JSON.stringify(first), /"drawings":|data:image|ref-support|ref-neck|<!-- reveal/)
      const full = await readLesson(templates, course, chapter.id, 'all')
      const reached = []
      async function visit(blocks) {
        for (const block of blocks) {
          reached.push(block)
          if (block.kind === 'entry') {
            await visit((await startExercise(root, course, chapter.id, block.exercise, block.stage)).blocks)
          }
          const ex = block.chart?.exercise
          if (!ex) continue
          const key = { course, version, chapter: chapter.id, exercise: ex.id, stage: ex.stage,
            exerciseRevision: ex.revision, dataDigest: ex.dataDigest }
          const { reference } = await previewReveal(root, key, 'reference')
          assert.ok(reference.drawings.length)
          if (course === 'candles-reading' && i === 0) {
            assert.deepEqual(reference.drawings.map(d => d.points.map(p => p.price)), [[98, 99], [88, 98], [99, 100]])
          }
          if (course === 'candles-reading' && i === 5 && ex.id === 'down' && !ex.parent) {
            assert.deepEqual(reference.drawings.map(d => d.kind), ['rectangle', 'horizontal'])
          }
          for (const target of ex.next ?? []) await visit((await previewReveal(root, key, target)).blocks)
        }
      }
      await visit(first.blocks)
      const payload = blocks => blocks.filter(b => ['chart','image','answer','example'].includes(b.kind))
        .map(b => b.chart?.title ?? b.alt ?? b.title).sort()
      assert.deepEqual(payload(reached), payload(full.blocks), chapter.id)
    }
  }
})

test('A24 starts each round blank even after drawing, saving and viewing the previous solution', async t => {
  const local = join(await temp(t), 'courses'), course = 'candles-reading'
  await addCourse(templates, local, course)
  const lesson = await readLesson(local, course, 'review')
  let blocks = lesson.blocks
  for (const [length, target] of [[7, 'second'], [11, 'third'], [14, 'solution']]) {
    const chart = blocks.find(b => b.chart).chart, ex = chart.exercise
    assert.equal(chart.bars.length, length)
    const key = { course, chapter: 'review', version: lesson.course.version, exercise: ex.id, stage: ex.stage,
      exerciseRevision: ex.revision, dataDigest: ex.dataDigest }
    const call = op => exerciseRequest(local, { ...op, key })
    assert.deepEqual((await call({ action: 'readExercise' })).drawings, [])
    const bar = chart.bars.at(-1)
    const drawings = [{ id: 'd1', kind: 'horizontal', points: [{ time: bar.time, price: bar.low }] }]
    await call({ action: 'saveExercise', expected: 0, drawings })
    const result = await call({ action: 'revealExercise', expected: 1, target })
    assert.equal(result.firstAttempt.drawings[0].points[0].price, bar.low)
    blocks = result.blocks
  }
  assert.ok(blocks.some(b => b.title?.includes('第三轮')))
})

test('malformed reveal declarations, out-of-bound references and wrong quote fields identify their chapter', async t => {
  const { root, lesson, chart, reveal } = await staged(t, 'channel')
  const check = async (file, mutate, pattern) => {
    const path = join(root, file), original = await readFile(path, 'utf8')
    await writeFile(path, mutate(original))
    const full = await readCourseDirectory(root, 'channel', structure, 'all')
    const messages = full.blocks.filter(b => b.kind === 'error').map(b => b.message).join(' ')
    assert.match(messages, /chapters\/channel.md.*第 \d+ 行/)
    assert.match(messages, pattern)
    await writeFile(path, original)
  }
  for (const [value, reason] of [['<!-- exercise typo -->', /格式/], ['<!-- reveal orphan question x -->\n内容\n<!-- \/reveal -->', /缺少父题/],
    ['<!-- reveal orphan question x -->', /未结束/], ['<!-- reveal support-projection question x -->\n[跳转](#x)\n<!-- /reveal -->', /跳转/]]) {
    await check('chapters/channel.md', s => s + '\n' + value, reason)
  }
  await check('charts/line-two.json', s => s.replace('../answers/support.json', '../../bad.json'), /越界/)
  await check('answers/support.json', s => s.replace('"price":100', '"snap":"high","price":100'), /points/)
  await check('answers/support.json', s => {
    const raw = JSON.parse(s)
    raw.drawings.push(raw.drawings[0])
    return JSON.stringify(raw)
  }, /drawings\[1\]/)
  const ref = join(root, 'answers/support.json')
  await writeFile(ref, '{}')
  const broken = await reveal(lesson, 'reference', 0, true)
  assert.match(broken.revealError, /参考格式无效/)
  assert.equal(chart(await reveal(lesson, 'test', broken.revision)).bars.length, 11)
})

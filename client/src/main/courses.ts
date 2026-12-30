import { realpath, lstat, readdir, readFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { trilogy, legacyId } from '../shared/learningCenter'
import { tools } from '../shared/lessonDrawings'
import { checkedReference } from './exerciseGeometry'
import { lessonSteps, type Section } from './lessonSteps'
import { dirname, join, relative, resolve, sep, isAbsolute } from 'node:path'
import type { Catalogue, Course, Progress, Lesson, LessonBlock, LessonChart, LessonBar } from '../shared/courses'

const validId = /^[a-z0-9][a-z0-9_-]{0,63}$/
export function idOf(value: unknown): string {
  if (typeof value !== 'string' || !validId.test(value) || /^(con|prn|aux|nul|com\d|lpt\d)$/.test(value))
    throw new Error('无效教材或章节 ID')
  return value
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('缺少非空文字字段')
  return value.trim()
}

async function directory(path: string) {
  const info = await lstat(path)
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('教材目录无效或为链接')
  return path
}

export async function courseRoot(base: string, id: string) {
  await directory(base)
  return directory(join(base, idOf(id)))
}

// Each reference is resolved against its declaring file, never the process cwd.
async function resourcePath(root: string, parent: string, ref: string, suffix: string) {
  if (!ref.endsWith(suffix) || /[\\:\x00-\x1f]/.test(ref) || isAbsolute(ref))
    throw new Error('不支持的资源路径 ' + ref)
  const file = resolve(dirname(parent), ref)
  const rel = relative(root, file)
  if (isAbsolute(rel) || rel.startsWith('..' + sep) || !rel) throw new Error('引用越界 ' + ref)
  let dir = root
  for (const part of rel.split(sep).slice(0, -1)) dir = await directory(join(dir, part))
  const info = await lstat(file)
  if (!info.isFile() || info.isSymbolicLink() || info.size > 2_000_000)
    throw new Error('资源必须是 2 MB 以内的普通文件 ' + ref)
  return file
}

async function resource(root: string, parent: string, ref: string, suffix: string) {
  const file = await resourcePath(root, parent, ref, suffix)
  return { file, content: await readFile(file, 'utf8') }
}

export async function manifest(root: string, expected?: string): Promise<Course> {
  const file = join(root, 'course.json')
  const raw = JSON.parse((await resource(root, file, 'course.json', '.json')).content)
  const id = idOf(raw.id)
  if (expected && id !== expected) throw new Error('course.json 的 ID 与目录名不一致')
  if (!Array.isArray(raw.chapters) || !raw.chapters.length || raw.chapters.length > 200)
    throw new Error('course.json 需要 1～200 章')
  const seen = new Set<string>()
  const chapters = raw.chapters.map((chapter: Record<string, unknown>) => {
    const key = idOf(chapter.id)
    if (seen.has(key)) throw new Error('重复章节 ID ' + key)
    seen.add(key)
    return { id: key, title: text(chapter.title), file: text(chapter.file) }
  })
  return { id, title: text(raw.title), version: text(raw.version), description: raw.description == null ? '' : text(raw.description), chapters }
}

export async function catalogue(templates: string, local: string): Promise<Catalogue> {
  const result: Catalogue = { available: [], installed: [], errors: [] }
  for (const [base, list] of [[templates, result.available], [local, result.installed]] as const) {
    try {
      await directory(base)
      for (const item of await readdir(base, { withFileTypes: true })) {
        if (item.name.startsWith('.') || item.isFile()) continue
        try {
          const book = await manifest(await courseRoot(base, item.name), item.name)
          list.push(book)
          if (base === local) book.progress = await loadProgress(local, book)
        }
        catch (e) {
          if (base === local) (result.invalidInstalled ??= []).push(item.name)
          result.errors.push((base === local ? '工作区 ' : '内置 ') + item.name + '/course.json · ' + String(e))
        }
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || base === templates) result.errors.push(String(e))
    }
  }
  const sequence: string[] = [...trilogy, legacyId]
  const rank = (id: string) => {
    const index = sequence.indexOf(id)
    return index < 0 ? sequence.length : index
  }
  for (const list of [result.available, result.installed]) {
    list.sort((a, b) => rank(a.id) - rank(b.id))
  }
  return result
}

function barsOf(data: unknown): LessonBar[] {
  if (!Array.isArray(data) || !data.length || data.length > 10000) throw new Error('需要 1～10000 根 K 线')
  let last = -Infinity
  return data.map((row, index) => {
    const { time, open, high, low, close, volume = 0 } = row ?? {}
    if (!Number.isSafeInteger(time) || Math.abs(time) > 8640000000000000 || time <= last ||
        ![open, high, low, close, volume].every(Number.isFinite) || volume < 0 ||
        high < Math.max(open, close) || low > Math.min(open, close))
      throw new Error('第 ' + (index + 1) + ' 根时间未递增或 OHLCV 无效')
    last = time
    return { time, open, high, low, close, volume }
  })
}

export function versionFolder(version: string) {
  if (typeof version !== 'string' || !version.trim() || /[\\/:\x00-\x1f]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(version) ||
      Buffer.byteLength(version) > 100 || Buffer.from(version).toString() !== version) throw new Error('无效的练习教材版本')
  return 'v-' + Buffer.from(version).toString('hex')
}

// The three published 0.1.2 question samples predate exercise IDs. Match only
// exact data within the original chapter; never infer relationships from filenames.
const legacyQuestions = new Map([
  ['channel:4c0ac9d07e1f10211b9cce1703df122c2842d9b2de0b453a784d49f1eca525f8', 'support-projection'],
  ['neckline:d4004589b4d9955dc184ddef268b649e5e3d7fe802f0aa1ef88209744f2d119b', 'neckline'],
  ['neckline:a8ec0fc29272df32a5efce26c177f23108d58c216103fb4368e68839ba90ccb8', 'inverse-neckline']
])

const referenceFiles = new WeakMap<LessonChart, { root: string; file: string; ref: string }>()
export async function readReference(chart: LessonChart) {
  const path = referenceFiles.get(chart)
  if (!path) throw Error('本题未提供参考图')
  const { content } = await resource(path.root, path.file, path.ref, '.json')
  try { return checkedReference(chart, JSON.parse(content)) }
  catch (e) { throw Error('参考格式无效 · ' + path.ref + ' · ' + String(e)) }
}

async function loadChart(root: string, chapter: string, ref: string, course: Course, legacyChapter: string | undefined, stages: Set<string>): Promise<LessonChart> {
  const { file, content } = await resource(root, chapter, ref, '.json')
  const spec = JSON.parse(content)
  if (!['simulated', 'historical'].includes(spec.source)) throw new Error('必须注明模拟或历史行情')
  const data = await resource(root, file, text(spec.data), '.json')
  const bars = barsOf(JSON.parse(data.content))
  const chart: LessonChart = { title: text(spec.title), timeframe: text(spec.timeframe), bars }
  if (spec.compareOnly !== undefined) {
    if (spec.compareOnly !== true || spec.exercise !== undefined) throw Error('compareOnly 仅用于只读对照图')
    chart.compareOnly = true
  }
  if (spec.source === 'historical') {
    if (spec.timezone !== 'UTC') throw new Error('历史数据须明确使用 UTC 时间')
    chart.history = { provider: text(spec.provider), symbol: text(spec.symbol), market: text(spec.market),
      license: text(spec.license), url: text(spec.url) }
  }
  const times = new Set(bars.map(b => b.time))
  if (spec.view) {
    const { start, end } = spec.view
    if (!times.has(start) || !times.has(end) || start >= end) throw new Error('初始视区须落在数据范围内')
    chart.view = { start, end }
  }
  const markers = spec.markers ?? (spec.marker ? [spec.marker] : [])
  if (!Array.isArray(markers) || markers.length > 100) throw new Error('标记应为最多 100 项的数组')
  chart.markers = markers.map(m => {
    if (!times.has(m.time)) throw new Error('标记时间没有对应 K 线')
    return { time: m.time, label: text(m.label) }
  })
  const legacy = course.id === 'price-structure' && course.version === '0.1.2' && legacyChapter
  if (spec.exercise !== undefined || legacy) {
    try {
      versionFolder(course.version)
      const h = chart.history
      const dataDigest = createHash('sha256').update(JSON.stringify([
        spec.source, h?.provider, h?.market, h?.symbol, chart.timeframe, bars
      ])).digest('hex')
      let ex = spec.exercise
      if (ex === undefined) {
        const id = legacyQuestions.get(`${legacy}:${dataDigest}`)
        if (!id) return chart
        ex = { schema: 1, id, stage: 'question', revision: 1, tools: Object.keys(tools) }
      }
      const id = idOf(ex?.id), stage = idOf(ex.stage)
      if (stage === 'reference') throw Error('exercise.stage 不能使用保留名 reference')
      const parent = ex.parent === undefined ? undefined : idOf(ex.parent)
      if (ex.schema !== 1 || !Number.isSafeInteger(ex.revision) || ex.revision < 1) throw new Error('练习格式或题目修订号无效')
      if (stages.has(`${id}/${stage}`)) throw new Error('重复练习阶段 ' + stage)
      if (parent && !stages.has(`${id}/${parent}`)) throw new Error('缺少同题的前序阶段 ' + parent)
      if (!Array.isArray(ex.tools) || !ex.tools.length || new Set(ex.tools).size !== ex.tools.length ||
          ex.tools.some((name: unknown) => typeof name !== 'string' || !Object.hasOwn(tools, name))) throw new Error('exercise.tools 练习工具无效')
      chart.exercise = { schema: 1, id, stage, parent, revision: ex.revision, tools: ex.tools, dataDigest }
      if (ex.inherit !== undefined) {
        if (!parent || typeof ex.inherit !== 'boolean') throw Error('exercise.inherit 只能用于有父阶段的练习')
        chart.exercise.inherit = ex.inherit
      }
      if (ex.reference !== undefined) {
        referenceFiles.set(chart, { root, file, ref: text(ex.reference) })
        chart.exercise.reference = true
      }
      stages.add(`${id}/${stage}`)
    } catch (e) {
      delete chart.exercise
      chart.exerciseError = `${ref} · ${spec.exercise?.id ?? '?'} / ${spec.exercise?.stage ?? '?'} · ${String(e)}`
    }
  }
  return chart
}

function cleanProgress(book: Course, raw: Progress): Progress {
  const ids = new Set(book.chapters.map(ch => ch.id))
  const current = ids.has(raw.chapter)
  const valid = (values?: string[]) => Array.isArray(values) ? [...new Set(values.filter(id => ids.has(id)))] : []
  const completed = valid(raw.completed)
  const visited = valid(raw.visited ?? [raw.chapter, ...completed])
  return {
    chapter: current ? raw.chapter : book.chapters[0].id,
    completed, visited, review: valid(raw.review),
    ...(current && typeof raw.lastReadAt === 'string' && Number.isFinite(Date.parse(raw.lastReadAt))
      ? { lastReadAt: raw.lastReadAt } : {}),
    section: current && typeof raw.section === 'string' ? raw.section.slice(0, 256) : '',
    version: book.version
  }
}

async function progressDir(local: string, create: boolean) {
  const config = join(dirname(local), '.hivelogic')
  const dir = join(config, 'learning')
  for (const path of [config, dir]) {
    if (create) await mkdir(path, { recursive: true })
    await directory(path)
  }
  return dir
}

async function loadProgress(local: string, book: Course): Promise<Progress | undefined> {
  try {
    const dir = await progressDir(local, false)
    const data = await resource(dir, join(dir, 'index'), book.id + '.json', '.json')
    return cleanProgress(book, JSON.parse(data.content))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('忽略不可用的学习记录', error)
    return undefined
  }
}

export async function saveProgress(local: string, id: string, progress?: Progress,
  change?: { reading?: boolean; complete?: boolean } | { review: boolean; chapter: string }) {
  const book = await manifest(await courseRoot(local, id), id)
  const dir = await progressDir(local, true)
  const target = join(dir, id + '.json')
  if (!progress && !change) return rm(target, { force: true })
  const old = await loadProgress(local, book)
  const update = (ids: string[], chapter: string, on: boolean) =>
    on ? [...ids, chapter] : ids.filter(key => key !== chapter)
  if (change && 'review' in change) {
    if (!old || !book.chapters.some(ch => ch.id === change.chapter)) throw Error('请先打开有效章节')
    progress = { ...old, review: update(old.review ?? [], change.chapter, change.review) }
  } else if (progress) {
    const chapter = progress.chapter
    const reading = change?.reading
    progress = {
      ...progress,
      completed: reading ? (change.complete === undefined ? old?.completed ?? [] :
        update(old?.completed ?? [], chapter, change.complete)) : progress.completed,
      visited: [...old?.visited ?? [], ...progress.visited ?? [], chapter, ...progress.completed],
      review: old?.review ?? progress.review,
      lastReadAt: reading ? new Date().toISOString() : progress.lastReadAt ?? old?.lastReadAt
    }
  }
  if (!progress) throw Error('缺少学习记录')
  const temp = join(dir, randomUUID() + '.tmp')
  try {
    await writeFile(temp, JSON.stringify(cleanProgress(book, progress)), { flag: 'wx' })
    await rename(temp, target)
  } finally { await rm(temp, { force: true }) }
}

export async function extractExample(local: string, id: string, chapter: string, file: string, name: string, source: string) {
  if (!/^[A-Za-z][A-Za-z0-9_]{0,62}\.py$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name))
    throw new Error('文件名须以英文字母开头，只用字母、数字、下划线及 .py 后缀')
  const lesson = await readLesson(local, id, chapter)
  const example = lesson.blocks.find(b => b.kind === 'example' && b.file === file)
  if (example?.kind !== 'example' || example.source !== source) throw new Error('示例已变化，请重载后重新核对源码')
  const dir = await directory(join(dirname(local), 'indicators'))
  try {
    await writeFile(join(dir, name), example.source, { flag: 'wx' })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('文件已存在，请换一个名字')
    throw e
  }
}

export async function readLesson(base: string, id: string, chapterId?: string, section: Section = 'initial'): Promise<Lesson> {
  const root = await courseRoot(base, id)
  const course = await manifest(root, id)
  const progress = await loadProgress(base, course)
  const lesson = await readCourseDirectory(root, chapterId ?? progress?.chapter, id, section)
  lesson.course.progress = progress
  return lesson
}

export async function readCourseDirectory(root: string, chapterId?: string, expected?: string, section: Section = 'initial'): Promise<Lesson> {
  await directory(root)
  const course = await manifest(root, expected)
  const chapter = chapterId === undefined ? course.chapters[0] : course.chapters.find(c => c.id === chapterId)
  if (!chapter) throw new Error('找不到章节 ' + chapterId)
  const blocks: LessonBlock[] = []
  try {
    const { file, content } = await resource(root, join(root, 'course.json'), chapter.file, '.md')
    const steps = lessonSteps(content, section)
    const { lines, stages } = steps
    let start = 0
    let code = false
    let separate = false
    const markdown = (end: number) => {
      const source = lines.slice(start, end).join('\n')
      if (source.trim()) blocks.push({ kind: 'markdown', text: source, ...(separate && { separate: true }) })
      separate = false
    }
    let count = 0, images = 0, examples = 0
    for (let i = 0; i < lines.length; i++) {
      if (steps.breaks.has(i)) {
        markdown(i)
        start = i
        separate = true
      }
      const asset = !code && lines[i].match(/^(!?)\[([^\]]+)\]\(([^)]+)\)\s*$/)
      if (asset) {
        markdown(i)
        const [, image, title, ref] = asset
        try {
          if (image) {
            const ext = ref.match(/\.(png|jpe?g|webp)$/i)?.[1]
            if (!ext || ++images > 16) throw new Error('仅支持 PNG、JPEG、WebP，每章最多 16 张')
            const path = await resourcePath(root, file, ref, '.' + ext)
            const mime = ext.toLowerCase().replace(/^jpg$/, 'jpeg')
            blocks.push({ kind: 'image', alt: title, src: 'data:image/' + mime + ';base64,' + (await readFile(path)).toString('base64') })
          } else if (ref.startsWith('#')) {
            blocks.push({ kind: 'anchor', title, anchor: ref.slice(1) })
          } else {
            if (++examples > 8) throw new Error('每章最多 8 个示例')
            const source = (await resource(root, file, ref, '.py')).content
            blocks.push({ kind: 'example', title, file: ref, source })
          }
        } catch (e) { blocks.push({ kind: 'error', message: chapter.file + ' · ' + ref + ' · ' + String(e) }) }
        start = i + 1
        continue
      }
      const fence = lines[i].match(/^\x60{3}([\w-]*)\s*$/)
      if (!fence) continue
      if (code) { if (!fence[1]) code = false; continue }
      if (!fence[1].startsWith('hivelogic-')) { code = true; continue }
      markdown(i)
      if (fence[1] === 'hivelogic-answer') {
        const end = lines.indexOf('\x60\x60\x60', i + 1)
        if (end > i + 2) {
          blocks.push({ kind: 'answer', title: lines[i + 1], text: lines.slice(i + 2, end).join('\n') })
          i = end
        } else blocks.push({ kind: 'error', message: chapter.file + ' · 解析块格式错误' })
        start = i + 1
        continue
      }
      const at = i
      let location = steps.location(at)
      const ref = lines[i + 1]?.trim()
      start = i + 1
      try {
        if (lines[i + 2]?.trim() !== '\x60\x60\x60') throw new Error('图表块应为三行')
        start = i + 3
        i += 2
        if (!['hivelogic-chart', 'hivelogic-reveal'].includes(fence[1]) || ++count > 16) throw new Error('未知图表块或超过单章 16 图限制')
        const reveal = fence[1] === 'hivelogic-reveal'
        const chart = await loadChart(root, file, ref, course, reveal ? undefined : chapter.id, stages)
        if (section === 'all') {
          if (chart.exercise) location += ' · ' + chart.exercise.id + '/' + chart.exercise.stage
          if (chart.exerciseError) throw Error('exercise · ' + chart.exerciseError)
          steps.validateChart(at, chart, reveal)
          if (chart.exercise?.reference) await readReference(chart)
        }
        blocks.push({ kind: 'chart', chart, reveal })
      } catch (e) { blocks.push({ kind: 'error', message: chapter.file + ' · ' + location + ' · ' + ref + ' · ' + String(e) }) }
    }
    markdown(lines.length)
    steps.finish(blocks)
  } catch (e) { blocks.push({ kind: 'error', message: chapter.file + ' · ' + String(e) }) }
  return { course, chapter, blocks }
}

export async function addCourse(templates: string, local: string, id: string) {
  const source = await courseRoot(templates, id)
  await mkdir(local, { recursive: true })
  await directory(local)
  const target = join(local, id)
  const temp = await mkdtemp(join(local, '.adding-'))
  let bytes = 0
  async function copy(dir: string, dest: string, depth: number) {
    if (depth > 10) throw new Error('教材目录层数过多')
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const from = join(dir, entry.name), to = join(dest, entry.name)
      if (entry.isDirectory()) {
        await mkdir(to)
        await copy(await directory(from), to, depth + 1)
      } else {
        if (!entry.isFile() || !/\.(md|json|webp|png|jpe?g|py)$/i.test(entry.name))
          throw new Error('不支持的文件或链接 ' + entry.name)
        bytes += (await lstat(from)).size
        if (bytes > 32_000_000) throw new Error('教材体积超过限制')
        await writeFile(to, await readFile(from), { flag: 'wx' })
      }
    }
  }
  try {
    const draft = join(temp, id)
    await mkdir(draft)
    await copy(source, draft, 0)
    const book = await manifest(draft, id)
    for (const chapter of book.chapters) {
      for (const block of (await readCourseDirectory(draft, chapter.id, id, 'all')).blocks) {
        if (block.kind === 'error') throw new Error(block.message)
        if (block.kind === 'chart' && block.chart.exerciseError) throw new Error(chapter.file + ' · ' + block.chart.exerciseError)
      }
    }
    const exists = await lstat(target).catch(e => {
      if (e.code !== 'ENOENT') throw e
    })
    if (exists) throw new Error('教材目录已存在，未覆盖 ' + id)
    await rename(draft, target)
  } finally { await rm(temp, { recursive: true, force: true }) }
}

export async function removeCourse(templates: string, local: string, id: string, trash: (path: string) => Promise<void>) {
  const root = await courseRoot(local, id)
  await manifest(root, id)
  const official = await realpath(templates).catch(e => {
    if (e.code !== 'ENOENT') throw e
    return resolve(templates)
  })
  if (relative(official, await realpath(local)) === '') throw new Error('不能移除内置教材原件')
  await trash(root)
}

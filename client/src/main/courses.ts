import { realpath, lstat, readdir, readFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep, isAbsolute } from 'node:path'
import type { Catalogue, Course, Lesson, LessonBlock, LessonChart, LessonBar } from '../shared/courses'

const validId = /^[a-z0-9][a-z0-9_-]{0,63}$/
function idOf(value: unknown): string {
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

async function courseRoot(base: string, id: string) {
  await directory(base)
  return directory(join(base, idOf(id)))
}

// Each reference is resolved against its declaring file, never the process cwd.
async function resource(root: string, parent: string, ref: string, suffix: string) {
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
  return { file, content: await readFile(file, 'utf8') }
}

async function manifest(root: string, expected?: string): Promise<Course> {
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
        try { list.push(await manifest(await courseRoot(base, item.name), item.name)) }
        catch (e) { result.errors.push(item.name + '/course.json · ' + String(e)) }
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || base === templates) result.errors.push(String(e))
    }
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

async function loadChart(root: string, chapter: string, ref: string): Promise<LessonChart> {
  const { file, content } = await resource(root, chapter, ref, '.json')
  const spec = JSON.parse(content)
  if (spec.source !== 'simulated') throw new Error('当前仅支持明确标注的模拟行情')
  const data = await resource(root, file, text(spec.data), '.json')
  const bars = barsOf(JSON.parse(data.content))
  const chart: LessonChart = { title: text(spec.title), timeframe: text(spec.timeframe), bars }
  if (spec.marker) {
    if (!bars.some(b => b.time === spec.marker.time)) throw new Error('标记时间没有对应 K 线')
    chart.marker = { time: spec.marker.time, label: text(spec.marker.label) }
  }
  return chart
}

export async function readLesson(base: string, id: string, chapterId?: string): Promise<Lesson> {
  const root = await courseRoot(base, id)
  return readCourseDirectory(root, chapterId, id)
}

export async function readCourseDirectory(root: string, chapterId?: string, expected?: string): Promise<Lesson> {
  await directory(root)
  const course = await manifest(root, expected)
  const chapter = chapterId === undefined ? course.chapters[0] : course.chapters.find(c => c.id === chapterId)
  if (!chapter) throw new Error('找不到章节 ' + chapterId)
  const blocks: LessonBlock[] = []
  try {
    const { file, content } = await resource(root, join(root, 'course.json'), chapter.file, '.md')
    const lines = content.replace(/\r\n?/g, '\n').split('\n')
    let start = 0
    let code = false
    const markdown = (end: number) => {
      const source = lines.slice(start, end).join('\n')
      if (source.trim()) blocks.push({ kind: 'markdown', text: source })
    }
    let count = 0
    for (let i = 0; i < lines.length; i++) {
      const fence = lines[i].match(/^\x60{3}([\w-]*)\s*$/)
      if (!fence) continue
      if (code) { if (!fence[1]) code = false; continue }
      if (!fence[1].startsWith('hivelogic-')) { code = true; continue }
      markdown(i)
      const ref = lines[i + 1]?.trim()
      start = i + 1
      try {
        if (lines[i + 2]?.trim() !== '\x60\x60\x60') throw new Error('图表块应为三行')
        start = i + 3
        i += 2
        if (fence[1] !== 'hivelogic-chart' || ++count > 16) throw new Error('未知图表块或超过单章 16 图限制')
        blocks.push({ kind: 'chart', chart: await loadChart(root, file, ref) })
      } catch (e) { blocks.push({ kind: 'error', message: chapter.file + ' · ' + ref + ' · ' + String(e) }) }
    }
    markdown(lines.length)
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
      const error = (await readLesson(temp, id, chapter.id)).blocks.find(b => b.kind === 'error')
      if (error) throw new Error(error.message)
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

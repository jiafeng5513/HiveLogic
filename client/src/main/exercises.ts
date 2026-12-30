import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { courseRoot, manifest, idOf, readReference, readCourseDirectory, readLesson, versionFolder } from './courses'
import { checkPrefix } from './lessonSteps'
import type { ExerciseSummary, Attempt, ExerciseKey, ExerciseRequest, ExerciseResult, Lesson, LessonChart } from '../shared/courses'
import { checkedDrawings } from './exerciseGeometry'

const limit = 1024 * 1024
const queue = new Map<string, Promise<void>>()

function checkedBlocks(lesson: Lesson) {
  for (const block of lesson.blocks) {
    if (block.kind === 'error') throw Error(block.message)
    if (block.kind === 'chart' && block.chart.exerciseError) throw Error(block.chart.exerciseError)
  }
  return lesson.blocks
}

export async function revealContent(root: string, key: ExerciseKey, chart: LessonChart, target: string) {
  if (target === 'reference') return { reference: await readReference(chart) }
  if (!chart.exercise?.next?.includes(target)) throw Error('目标不属于当前阶段')
  const lesson = await readCourseDirectory(root, key.chapter, key.course, { id: key.exercise, stage: target })
  if (lesson.course.version !== key.version) throw Error('教材版本已变化')
  const blocks = checkedBlocks(lesson)
  for (const block of blocks) if (block.kind === 'chart') checkPrefix(chart, block.chart)
  if (!blocks.length) throw Error('揭晓内容为空')
  return { blocks }
}

export async function previewReveal(root: string, key: ExerciseKey, target: string) {
  const lesson = await readCourseDirectory(root, key.chapter, key.course, { id: key.exercise, stage: key.stage })
  const chart = findChart(lesson, key)
  if (chart.exercise?.dataDigest !== key.dataDigest || lesson.course.version !== key.version) throw Error('预览已变化，请重载')
  return revealContent(root, key, chart, target)
}

export async function startExercise(root: string, course: string, chapter: string, exercise: string, stage: string) {
  const lesson = await readCourseDirectory(root, chapter, course, { id: idOf(exercise), stage: idOf(stage), entry: true })
  return { blocks: checkedBlocks(lesson) }
}

function findChart(lesson: Lesson, key: ExerciseKey) {
  const block = lesson.blocks.find(b => b.kind === 'chart' && b.chart.exercise?.id === key.exercise && b.chart.exercise.stage === key.stage)
  if (block?.kind !== 'chart' || !block.chart.exercise) throw new Error('找不到练习，请重载本章')
  return block.chart
}

// Never follow a linked component, including .hivelogic itself. Reads create nothing.
async function checkFolders(root: string, parts: string[], create: boolean) {
  let dir = root
  for (const part of parts) {
    dir = join(dir, part)
    if (create) await mkdir(dir).catch(e => { if (e.code !== 'EEXIST') throw e })
    const stat = await lstat(dir)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('练习目录无效或为链接：' + part)
  }
}

async function previous(file: string, key: ExerciseKey, chart: LessonChart) {
  const stat = await lstat(file)
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > limit) throw new Error('练习记录无效、为链接或超过 1 MiB')
  const raw = JSON.parse(await readFile(file, 'utf8'))
  if (raw?.schema !== 1) throw new Error('无法读取此版本的练习记录，已保护原件')
  if (Object.entries(key).some(([k, v]) => raw[k] !== v)) throw new Error('题目或行情已变化，不能套用旧记录，原件已保留')
  if (!Number.isSafeInteger(raw.revision) || raw.revision < 1 || typeof raw.updatedAt !== 'string' ||
      !Number.isFinite(Date.parse(raw.updatedAt))) throw new Error('练习记录损坏')
  let firstAttempt: Attempt | undefined
  if (raw.firstAttempt != null) {
    if (!Number.isFinite(Date.parse(raw.firstAttempt.at))) throw Error('首次作答记录损坏')
    firstAttempt = { drawings: checkedDrawings(raw.firstAttempt.drawings, chart), at: raw.firstAttempt.at }
  }
  return { updatedAt: raw.updatedAt as string, revision: raw.revision as number, drawings: checkedDrawings(raw.drawings, chart), firstAttempt }
}

async function run(local: string, parts: string[], file: string, op: ExerciseRequest, active: () => boolean): Promise<ExerciseResult> {
  if (!active()) throw new Error('工作区已切换')
  const lesson = await readLesson(local, op.key.course, op.key.chapter, { id: op.key.exercise, stage: op.key.stage })
  const chart = findChart(lesson, op.key)
  const ex = chart.exercise!
  const key: ExerciseKey = { course: lesson.course.id, version: lesson.course.version, chapter: lesson.chapter.id,
    exercise: ex.id, stage: ex.stage, exerciseRevision: ex.revision, dataDigest: ex.dataDigest }
  if (Object.entries(key).some(([k, v]) => op.key[k as keyof ExerciseKey] !== v)) throw new Error('教材、题目或行情已变化，请重载本章')
  if (op.action === 'resetExercise') {
    if (ex.parent) throw Error('请从首阶段重做整题')
    await checkFolders(dirname(local), parts, false)
    const dir = dirname(file)
    const names = (await readdir(dir)).filter(n => n.endsWith('.json')).sort()
    const hash = createHash('sha256')
    for (const name of names) {
      const path = join(dir, name)
      const stat = await lstat(path)
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) throw Error('练习记录异常，未重置')
      hash.update(name).update(await readFile(path))
    }
    const token = hash.digest('hex')
    const stages = names.filter(n => !n.includes('.draft-')).map(n => n.slice(0, -5))
    if (!op.confirm) return { revision: 0, drawings: [], resetPlan: { stages, token } }
    if (!active() || op.confirm !== token) throw Error('练习已变化，请重新确认')
    // One same-volume rename retires every branch together, including drafts.
    await rename(dir, dir + '.backup-' + randomUUID())
    return { revision: 0, drawings: [] }
  }
  const draft = op.action === 'saveExerciseDraft'
  let saved
  try {
    await checkFolders(dirname(local), parts, op.action !== 'readExercise')
    if (!draft) saved = await previous(file, key, chart)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || draft) throw e
  }
  const revision = saved?.revision ?? 0
  let initial = saved?.drawings ?? []
  if (!saved && ex.parent && !draft) {
    const parent = await readLesson(local, key.course, key.chapter, { id: key.exercise, stage: ex.parent })
    const parentChart = findChart(parent, { ...key, stage: ex.parent })
    checkPrefix(parentChart, chart)
    const parentKey = { ...key, stage: ex.parent, exerciseRevision: parentChart.exercise!.revision, dataDigest: parentChart.exercise!.dataDigest }
    const prior = await previous(join(dirname(file), ex.parent + '.json'), parentKey, parentChart)
    if (!prior.firstAttempt) throw Error('请先揭晓前一阶段')
    if (ex.inherit !== false) initial = checkedDrawings(prior.firstAttempt.drawings, chart)
  }
  if (op.action === 'readExercise') return { revision, drawings: initial, ...(saved?.firstAttempt && { firstAttempt: saved.firstAttempt }) }
  if (!draft && op.expected !== revision) throw new Error('练习已由其他窗口修改，请重新载入或另存草稿')
  if (op.action === 'revealExercise') {
    if (op.target === 'reference' ? !ex.reference : !ex.next?.includes(op.target)) throw Error('未声明此揭晓目标')
    if (saved?.firstAttempt) return { revision, drawings: initial, firstAttempt: saved.firstAttempt,
      ...await revealContent(join(local, key.course), key, chart, op.target) }
    if (!initial.length && op.allowBlank !== true) throw Error('请确认空白揭晓')
  }
  const drawings = op.action === 'revealExercise' ? initial : checkedDrawings(op.drawings, chart)
  const next = revision + 1
  const updatedAt = new Date().toISOString()
  const firstAttempt = op.action === 'revealExercise' ? { drawings, at: updatedAt } : saved?.firstAttempt
  const content = JSON.stringify({ schema: 1, ...key, revision: next, updatedAt, drawings, firstAttempt: firstAttempt ?? null })
  if (Buffer.byteLength(content) > limit) throw new Error('练习记录超过 1 MiB')
  const temp = join(dirname(file), randomUUID() + '.tmp')
  const target = draft ? join(dirname(file), `${key.stage}.draft-${randomUUID()}.json`) : file
  try {
    await writeFile(temp, content, { flag: 'wx' })
    if (!active()) throw new Error('工作区已切换')
    await rename(temp, target)
  } finally { await rm(temp, { force: true }) }
  if (op.action === 'revealExercise') {
    // The snapshot is durable even if a removable resource disappears. Return
    // the committed revision so retrying won't be mistaken for a stale editor.
    const result = { revision: next, drawings, firstAttempt }
    try { return { ...result, ...await revealContent(join(local, key.course), key, chart, op.target) } }
    catch (e) { return { ...result, revealError: String(e) } }
  }
  return { revision: next, drawings, draft: draft ? target : undefined }
}

export async function exerciseRequest(local: string, op: ExerciseRequest, active = () => true): Promise<ExerciseResult> {
  const k = op.key
  const parts = ['.hivelogic', 'learning', 'exercises', idOf(k.course), versionFolder(k.version), idOf(k.chapter), idOf(k.exercise)]
  const file = join(dirname(local), ...parts, idOf(k.stage) + '.json')
  const group = dirname(file)
  const task = (queue.get(group) ?? Promise.resolve()).then(() => run(local, parts, file, op, active))
  const tail = task.then(() => {}, () => {})
  queue.set(group, tail)
  try { return await task } finally { if (queue.get(group) === tail) queue.delete(group) }
}

export async function exerciseSummary(local: string, id: string): Promise<ExerciseSummary[]> {
  const root = await courseRoot(local, id)
  const book = await manifest(root, id)
  const base = dirname(local)
  const parts = ['.hivelogic', 'learning', 'exercises', book.id]
  try { await checkFolders(base, parts, false) } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
  const summaries = new Map<string, ExerciseSummary>()
  const directory = join(base, ...parts)
  // Exclude reset backups and drafts. Resolve only stages with a saved record.
  for (const version of await readdir(directory, { withFileTypes: true })) {
    if (!version.isDirectory() || !/^v-[a-f0-9]+$/.test(version.name)) continue
    const folder = join(directory, version.name)
    for (const chapter of await readdir(folder, { withFileTypes: true })) {
      if (!chapter.isDirectory() || !book.chapters.some(ch => ch.id === chapter.name)) continue
      const path = join(folder, chapter.name)
      for (const exercise of await readdir(path, { withFileTypes: true })) {
        if (!exercise.isDirectory() || exercise.name.includes('.')) continue
        const dir = join(path, exercise.name)
        for (const name of await readdir(dir)) {
          if (!/^[a-z0-9_-]+\.json$/.test(name)) continue
          const stage = name.slice(0, -5)
          const summary = summaries.get(chapter.name) ?? { chapter: chapter.name, compatible: false }
          summaries.set(chapter.name, summary)
          try {
            if (version.name !== versionFolder(book.version)) continue
            const lesson = await readCourseDirectory(root, chapter.name, id, { id: exercise.name, stage })
            const block = lesson.blocks.find(b => b.kind === 'chart' && b.chart.exercise?.id === exercise.name &&
              b.chart.exercise.stage === stage)
            if (block?.kind !== 'chart' || !block.chart.exercise) continue
            const ex = block.chart.exercise
            const saved = await previous(join(dir, name), { course: id, version: book.version, chapter: chapter.name,
              exercise: ex.id, stage, exerciseRevision: ex.revision, dataDigest: ex.dataDigest }, block.chart)
            summary.compatible = true
            if (!summary.updatedAt || Date.parse(saved.updatedAt) > Date.parse(summary.updatedAt)) summary.updatedAt = saved.updatedAt
          } catch { /* A corrupt record must not hide the rest of the library. */ }
        }
      }
    }
  }
  return [...summaries.values()]
}

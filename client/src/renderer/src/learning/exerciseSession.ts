import type { ExerciseKey, ExerciseRequest, ExerciseResult } from '../../../shared/courses'
import type { Drawing } from '../../../shared/lessonDrawings'

export type ExerciseLocation = { root: string; key: ExerciseKey; preview?: boolean }
export type ExerciseStatus = {
  label: string; error?: string; locked?: boolean; dirty?: boolean
}

// One writer per mounted exercise. Items are immutable snapshots: editing a
// handle or undoing an edit replaces the array, never mutates pending writes.
export function createWriter(key: ExerciseKey, send: (op: ExerciseRequest) => Promise<ExerciseResult>,
  status: (state: ExerciseStatus) => void, restore: (drawings: Drawing[], first?: ExerciseResult['firstAttempt']) => void) {
  let revision = 0, sequence = 0, saved = 0
  let snapshot: Drawing[] = []
  let running: Promise<boolean> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false, ready = false
  let failure = ''
  const dirty = () => sequence !== saved
  function fail(e: unknown) {
    failure = String(e)
    status({ label: ready ? '未保存' : '只读', error: failure, dirty: dirty(), locked: !ready })
    return false
  }

  async function load() {
    if (running || disposed) return false
    clearTimeout(timer)
    ready = false
    status({ label: '正在读取练习…', locked: true })
    try {
      const result = await send({ action: 'readExercise', key })
      if (disposed) return false
      revision = result.revision
      snapshot = result.drawings
      saved = sequence
      restore(snapshot, result.firstAttempt)
      ready = true
      failure = ''
      status({ label: revision ? '已保存' : '自动保存' })
      return true
    } catch (e) { return !disposed && fail(e) }
  }

  async function write() {
    while (!disposed && dirty()) {
      const sent = sequence
      status({ label: '保存中…', dirty: true })
      try {
        const result = await send({ action: 'saveExercise', key, expected: revision, drawings: snapshot })
        if (disposed) return false
        revision = result.revision
        saved = sent
        failure = ''
      } catch (e) { return !disposed && fail(e) }
    }
    if (!disposed) status({ label: '已保存' })
    return !disposed
  }
  function flush() {
    clearTimeout(timer)
    if (!dirty()) return Promise.resolve(true)
    if (!ready || disposed) return Promise.resolve(false)
    return running ??= write().finally(() => { running = undefined })
  }
  return {
    load, flush, dirty,
    async reveal(target: string, allowBlank: boolean) {
      if (!ready || disposed || !await flush()) throw Error('请先完成练习保存')
      if (disposed || dirty()) throw Error('作图已更改，请重试')
      const result = await send({ action: 'revealExercise', key, target, expected: revision, allowBlank })
      if (disposed) return
      revision = result.revision
      status({ label: '已保存' })
      return result
    },
    get error() { return failure },
    change(items: Drawing[]) {
      if (!ready || disposed) return
      snapshot = items
      sequence++
      status({ label: '未保存', dirty: true, error: failure })
      clearTimeout(timer)
      if (!running && !failure) timer = setTimeout(flush, 400)
    },
    async draft() {
      if (running || disposed || !dirty()) return
      try {
        const result = await send({ action: 'saveExerciseDraft', key, expected: revision, drawings: snapshot })
        if (!disposed) return result.draft
      } catch (e) { if (!disposed) fail(e) }
      return undefined
    },
    dispose() { disposed = true; clearTimeout(timer) }
  }
}

const writers = new Map<ReturnType<typeof createWriter>, ExerciseKey>()

export function registerWriter(writer: ReturnType<typeof createWriter>, key: ExerciseKey) {
  writers.set(writer, key)
  return () => { writers.delete(writer); writer.dispose() }
}

export async function flushExercises(course?: string, exercise?: ExerciseKey) {
  const excluded = new Set<ReturnType<typeof createWriter>>()
  // Recheck after every await: another chart could have changed in the meantime.
  while (true) {
    const pending = Array.from(writers).find(([w, k]) => (!course || k.course === course) &&
      (!exercise || (exercise.chapter === k.chapter && exercise.version === k.version && exercise.exercise === k.exercise)) && w.dirty() && !excluded.has(w))
    if (!pending) return true
    const [writer, key] = pending
    if (await writer.flush() || !writers.has(writer)) continue
    if (exercise) return false
    if (!window.confirm(`${key.course} · ${key.chapter} · ${key.exercise}\n练习保存失败：${writer.error}\n\n放弃本地未保存的标注并离开？取消可返回重试或另存草稿。`)) return false
    excluded.add(writer)
  }
}

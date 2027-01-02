import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ApplicationError } from '../../shared/application/contract'
import { readSource } from './readSource'

export const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const conflict = (message: string): never => { throw new ApplicationError('VERSION_CONFLICT', message) }

// macOS exposes /var and /tmp through system links. Reject any further redirection.
function isDirectDirectory(path: string) {
  if (!lstatSync(path).isDirectory()) return false
  const absolute = resolve(path)
  const actual = realpathSync(absolute)
  return actual === absolute || (process.platform === 'darwin' &&
    /^\/(var|tmp)\//.test(absolute) && actual === '/private' + absolute)
}

export class Copies {
  private readonly base = mkdtempSync(join(tmpdir(), 'hl-copy-'))
  private readonly changes = new Map<string, { path: string; root: string; version: string; next: string; phase: 'preview'|'applied'|'reverted' }>()
  private closed = false

  private check(dir: string) {
    if (this.closed || [this.base, dir].some(p => !isDirectDirectory(p)))
      conflict('副本目录已改变')
  }

  private source(root: string, path: string, version: string) {
    if (!path.startsWith('indicators/') || !isDirectDirectory(root))
      throw new ApplicationError('PERMISSION_DENIED', '仅允许已共享的指标')
    const source = readSource(root, path)
    if (source.version !== version) conflict('源文件已变更，请重新共享')
    return source.text
  }

  preview(root: string, path: string, version: string, find: string, replace: string) {
    if (this.changes.size >= 16) throw new ApplicationError('LIMIT_EXCEEDED', '每次配对最多 16 个副本')
    const text = this.source(root, path, version)
    if (!find || find === replace || text.indexOf(find) < 0 || text.indexOf(find) !== text.lastIndexOf(find))
      conflict('原文须唯一匹配且修改后内容须不同')
    const next = text.replace(find, () => replace)
    if (Buffer.byteLength(next) > 16384 || Buffer.byteLength(text) > 16384)
      throw new ApplicationError('LIMIT_EXCEEDED', '副本最多 16 KiB')
    const id = randomUUID()
    const dir = join(this.base, id)
    this.check(this.base)
    mkdirSync(dir, { mode: 0o700 })
    writeFileSync(join(dir, 'current'), text, { flag: 'wx', mode: 0o600 })
    writeFileSync(join(dir, 'preview'), next, { flag: 'wx', mode: 0o600 })
    this.changes.set(id, { path, root, version, next: hash(next), phase: 'preview' })
    const line = text.slice(0, text.indexOf(find)).split('\n').length
    return { changeId: id, phase: 'preview', path, scope: 'isolated-copy', version, proposedVersion: hash(next),
      diff: '@@ line ' + line + ' @@\n-' + find.replaceAll('\n','\n-') + '\n+' + replace.replaceAll('\n','\n+') }
  }

  private resolveChange(id: string, phase: 'preview'|'applied') {
    const change = this.changes.get(id)
    if (!change || change.phase !== phase) throw new ApplicationError('STALE_REF', '副本不存在或阶段不符')
    const dir = join(this.base, id)
    this.check(dir)
    this.source(change.root, change.path, change.version)
    const read = (name: string, expected: string) => {
      const file = join(dir, name)
      const st = lstatSync(file)
      if (!st.isFile() || st.nlink !== 1 || st.size > 16384) conflict('副本文件类型或大小异常')
      const text = readFileSync(file, 'utf8')
      if (hash(text) !== expected) conflict('副本或恢复点已被修改，停止覆盖')
      return text
    }
    const current = read('current', phase === 'preview' ? change.version : change.next)
    return { change, dir, current, read }
  }

  applied(id: string) { return this.resolveChange(id, 'applied').current }

  commit(id: string, expected: string, revert: boolean) {
    const { change, dir, current, read } = this.resolveChange(id, revert ? 'applied' : 'preview')
    if (hash(current) !== expected) conflict('副本版本不匹配')
    const next = revert ? read('restore', change.version) : read('preview', change.next)
    if (!revert) writeFileSync(join(dir, 'restore'), current, { flag: 'wx', mode: 0o600 })
    const temp = join(dir, randomUUID())
    writeFileSync(temp, next, { flag: 'wx', mode: 0o600 })
    renameSync(temp, join(dir, 'current'))
    change.phase = revert ? 'reverted' : 'applied'
    return { changeId: id, phase: change.phase, path: change.path, scope: 'isolated-copy',
      version: hash(next), restoreVersion: change.version }
  }

  close() {
    this.closed = true
    this.changes.clear()
    rmSync(this.base, { recursive: true, force: true })
  }
}

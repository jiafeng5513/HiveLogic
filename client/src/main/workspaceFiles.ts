import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import type { FileAction, IndicatorFile } from '../shared/ipc'

const roots = ['indicators', 'strategies', 'library', 'research']

export function managedPath(root: string, path: string, allowRoot = false) {
  const parts = path.split('/')
  if (!roots.includes(parts[0]) || (!allowRoot && parts.length < 2))
    throw new Error('只能在工作区的四个脚本目录内操作，不能修改根目录')
  let current = root
  for (const part of parts) {
    if (!part || /^[.]|[. ]$|[\\/:*?"<>|\x00-\x1f]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)
        || ['node_modules','venv','__pycache__'].includes(part))
      throw new Error('文件名或路径无效')
    current = join(current, part)
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error('不能操作符号链接')
  }
  return current
}

function checkCopy(path: string) {
  const info = lstatSync(path)
  if (info.isDirectory()) {
    for (const name of readdirSync(path)) checkCopy(join(path, name))
  } else if (!info.isFile()) throw new Error('无法复制符号链接或特殊文件')
}

export async function applyFileAction(root: string, action: FileAction, shell: {
  trashItem(path: string): Promise<void>
  showItemInFolder(path: string): void
}) {
  const { op, path } = action
  const source = managedPath(root, path, op === 'show')
  if (op === 'show') return shell.showItemInFolder(source)
  if (op === 'trash') return shell.trashItem(source)
  if (op === 'file') return writeFileSync(source, '', { flag: 'wx' })
  if (op === 'folder') { mkdirSync(source); return }
  if (op !== 'move' && op !== 'copy') throw new Error('未知操作')
  const dest = managedPath(root, action.target)
  if (path.split('/')[0] !== action.target.split('/')[0]) throw new Error('请在同一根目录内操作')
  if (existsSync(dest)) throw new Error('目标已存在，请更换名称')
  if (!relative(source, dirname(dest)).startsWith('..') ||
      dirname(dest).toLowerCase().startsWith(source.toLowerCase() + '/'))
    throw new Error('不能将目录放入自身')
  if (op === 'move') renameSync(source, dest)
  else {
    checkCopy(source)
    cpSync(source, dest, { recursive: true, force: false, errorOnExist: true })
  }
}

export function listPyFilesInDir(dir: string, prefix = ''): IndicatorFile[] {
  if (!existsSync(dir) || lstatSync(dir).isSymbolicLink()) return []
  const result: IndicatorFile[] = []
  const entries = readdirSync(dir, { withFileTypes: true })
  entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
  for (const item of entries) {
    if (item.name.startsWith('.') || ['node_modules','venv','__pycache__'].includes(item.name)) continue
    const path = join(dir, item.name)
    const name = prefix + item.name
    if (item.isDirectory()) result.push(...listPyFilesInDir(path, name + '/'))
    else if (item.isFile() && item.name.endsWith('.py') && item.name !== '__init__.py')
      result.push({ name, path })
  }
  return result
}

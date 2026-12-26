import { managedPath } from './workspaceFiles'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { scriptFilename } from '../shared/scriptTemplate'
import type { StrategyFile } from '../shared/ipc'

export function createScript(workspace: string, folder: 'indicators' | 'strategies', filename: string, source: string, subdir = ''): StrategyFile {
  if (folder !== 'indicators' && folder !== 'strategies') throw new Error('脚本目录无效')
  const name = (subdir ? subdir + '/' : '') + scriptFilename(filename)
  managedPath(workspace, folder + '/' + name)
  const directory = join(realpathSync(workspace), folder)
  mkdirSync(directory, { recursive: true })
  if (realpathSync(directory) !== directory) throw new Error('脚本目录不能是符号链接')
  const path = join(directory, name)
  try {
    writeFileSync(path, source, { encoding: 'utf8', flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new Error(name + ' 已存在，请更换文件名')
    throw error
  }
  return { name, path: join(workspace, folder, name) }
}

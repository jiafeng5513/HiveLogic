import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strategyFilename } from '../shared/strategyTemplate'
import type { StrategyFile } from '../shared/ipc'

export function createStrategy(workspace: string, filename: string, source: string): StrategyFile {
  const name = strategyFilename(filename)
  const directory = join(realpathSync(workspace), 'strategies')
  mkdirSync(directory, { recursive: true })
  if (realpathSync(directory) !== directory) throw new Error('策略目录不能是符号链接')
  const path = join(directory, name)
  try {
    writeFileSync(path, source, { encoding: 'utf8', flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new Error(name + ' 已存在，请更换文件名')
    throw error
  }
  return { name, path: join(workspace, 'strategies', name) }
}

import { openSync, constants, closeSync, readFileSync, fstatSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { createHash } from 'node:crypto'
import { managedPath } from '../workspaceFiles'

// Only invoked for the editor document chosen in the pairing panel.
export function readSource(root: string, path: string) {
  if (!isAbsolute(root) || !path.endsWith('.py') || path.length > 512) throw Error('Invalid document')
  const file = managedPath(root, path)
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1048576) throw Error('Invalid source file')
    const text = readFileSync(fd, 'utf8')
    return { text, version: createHash('sha256').update(text).digest('hex') }
  } finally { closeSync(fd) }
}

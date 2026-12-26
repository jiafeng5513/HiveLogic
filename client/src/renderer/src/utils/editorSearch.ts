import type { WorkspaceTreeNode } from '../../../shared/ipc'

export type FileEntry = { path: string; name: string; size?: number }
export type Hit = FileEntry & { line?: number; column?: number; length?: number; excerpt?: string }

export function searchableFiles(nodes: readonly WorkspaceTreeNode[], prefix = ''): FileEntry[] {
  return nodes.flatMap<FileEntry>(node => {
    if (node.name === '.hivelogic') return []
    const name = prefix + node.name
    return node.kind === 'dir' ? searchableFiles(node.children ?? [], name + '/') :
      [{ path: node.path, name, size: node.size }]
  })
}

export function quickFiles(files: FileEntry[], query: string): Hit[] {
  const parts = query.trim().toLowerCase().replaceAll('\\', '/').split(/\s+/)
  const hits: { file: FileEntry; score: number }[] = []
  for (const file of files) {
    const path = file.name.toLowerCase()
    const base = path.slice(path.lastIndexOf('/') + 1)
    let score = 0
    for (const part of parts) {
      if (base.startsWith(part)) continue
      if (base.includes(part)) score += 1
      else if (path.includes(part)) score += 2
      else {
        let offset = 0
        for (const ch of part) {
          const position = path.indexOf(ch, offset)
          if (position < 0) { score = Infinity; break }
          offset = position + ch.length
        }
        score += 3
      }
    }
    if (Number.isFinite(score)) hits.push({ file, score })
  }
  return hits.sort((a, b) => a.score - b.score).map(item => item.file)
}

export async function searchText(files: FileEntry[], query: string,
  read: (path: string) => Promise<string>, buffer: (path: string) => string | undefined,
  cancelled: () => boolean, limit = 300) {
  const hits: Hit[] = []
  let skipped = 0
  if (!query) return { hits, skipped }
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  for (const file of files) {
    if (cancelled()) break
    let text = buffer(file.path)
    if (text === undefined) {
      if ((file.size ?? 0) > 2 * 1024 * 1024) { skipped++; continue }
      try { text = await read(file.path) } catch { skipped++; continue }
      if (cancelled()) break
      if (text.includes('\0')) { skipped++; continue }
    }
    let line = 0
    for (const content of text.split(/\r\n?|\n/)) {
      line++
      for (const match of content.matchAll(pattern)) {
        const start = match.index!
        const excerpt = content.slice(Math.max(0, start - 48), start + query.length + 85).trim()
        hits.push({ ...file, line, column: start + 1, length: match[0].length, excerpt })
        if (hits.length === limit) return { hits, skipped }
      }
    }
  }
  return { hits, skipped }
}

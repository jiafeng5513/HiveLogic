import { editor } from 'monaco-editor'
import { ApplicationError, type Output } from '../../../shared/application/contract'
import { workspaceStore } from '../stores/workspace'
import { layoutStore } from '../stores/layout'
import { toWorkspaceRelative } from '../utils/workspacePaths'
import { byFile } from '../stores/problems'
import { diagnosticsCurrent, paths } from '../stores/language'
import { documentSnapshot } from '../stores/editorDocuments'
import { excerpt, redact } from './redact'

export function currentDocument() {
  const path = workspaceStore.state.activeEditorPath
  const root = workspaceStore.workspacePath.value
  if (!path || !root || !path.endsWith('.py')) return
  const relative = toWorkspaceRelative(root, path)
  const doc = documentSnapshot(path)
  if (!relative || !doc || paths.get(doc.model) !== path) return
  const view = editor.getEditors().find(e => e.getModel() === doc.model)
  const selected = view?.getSelection()
  return { path, root, relative, ...doc, selected: selected && !selected.isEmpty() ? selected : null }
}

type Attached = NonNullable<ReturnType<typeof currentDocument>>
function selectionText(doc: Attached) {
  const { model, selected } = doc
  if (!selected) throw new ApplicationError('NOT_READY', '请先选中代码')
  // Mask using the whole source line even if the user selects only the secret value.
  const lines = model.getLinesContent()
  const safe = redact(lines.join('\n')).split('\n')
  if (lines.length !== safe.length) return { text: '[redacted]', redacted: true, truncated: false }
  let redacted = false
  const text = lines.slice(selected.startLineNumber - 1, selected.endLineNumber).map((line, i) => {
    const n = selected.startLineNumber + i
    if (line !== safe[n-1]) { redacted = true; return '[redacted]' }
    return line.slice(i ? 0 : selected.startColumn - 1, n === selected.endLineNumber ? selected.endColumn - 1 : undefined)
  }).join('\n')
  return { ...excerpt(text), redacted }
}

function diagnosticSnapshot(doc: Attached, contextRef: string): Output<'diagnostics_list'> {
  const problems = byFile.get(doc.path) ?? []
  const logs = layoutStore.state.logs.filter(log => log.file === doc.path)
  const entries = [
    ...problems.map(p => ({ source: 'editor' as const, line: p.line, column: p.column, severity: String(p.severity), message: p.message })),
    ...logs.reverse().map(l => ({ source: 'log' as const, line: l.line ?? null, column: null, severity: l.level, message: l.message }))
  ]
  return { contextRef, path: doc.relative, modelVersion: doc.model.getVersionId(),
    stale: !diagnosticsCurrent(doc.path), truncated: entries.length > 40 || entries.some(e => e.message.length > 512),
    entries: entries.slice(0,40).map(e => ({ ...e, message: redact(e.message).slice(0,512) })) }
}

export class DocumentAccess {
  private readonly contextRef = crypto.randomUUID()
  private doc?: Attached
  private modelVersion = 0
  private diskVersion = ''
  private disk?: Output<'workspace_read'>
  private draft?: Output<'editor_context'>
  private diagnostics?: Output<'diagnostics_list'>

  async attach(profile: string, action: 'disk' | 'draft' | 'selection' | 'diagnostics') {
    const doc = currentDocument()
    if (!doc || doc.model.getValueLength() > 1048576)
      throw new ApplicationError('NOT_READY', '请选择已打开且不超过 1 MiB 的工作区 Python 文件')
    const version = doc.model.getVersionId()
    const disk = await window.api.bridge.readSource(profile, doc.root, doc.relative)
    if (!disk || currentDocument()?.model !== doc.model || doc.model.getVersionId() !== version ||
        (this.doc && (this.doc.model !== doc.model || this.doc.path !== doc.path ||
          version !== this.modelVersion || disk.version !== this.diskVersion)))
      throw new ApplicationError('VERSION_CONFLICT', '文档不可用或版本已变化，请重新配对')
    const base = { path: doc.relative, contextRef: this.contextRef, diskVersion: disk.version, diskChanged: disk.text !== doc.disk }
    if (action === 'diagnostics') this.diagnostics = diagnosticSnapshot(doc, this.contextRef)
    else if (action === 'disk') this.disk = { ...base, ...excerpt(disk.text) }
    else {
      const s = action === 'selection' ? doc.selected : null
      this.draft = { ...base, modelVersion: version, modified: doc.modified,
        differsFromDisk: doc.model.getValue() !== disk.text,
        selection: s && { startLine: s.startLineNumber, startColumn: s.startColumn, endLine: s.endLineNumber, endColumn: s.endColumn },
        ...(action === 'selection' ? selectionText(doc) : excerpt(doc.model.getValue())) }
    }
    this.doc = doc
    this.modelVersion = version
    this.diskVersion = disk.version
  }

  async editable(profile: string) {
    const disk = await this.read(profile, 'workspace_read')
    if (!('redacted' in disk) || disk.truncated || disk.redacted || !this.doc?.relative.startsWith('indicators/'))
      throw new ApplicationError('PERMISSION_DENIED', '只允许完整、未脱敏的共享指标')
    return { path: this.doc.relative, version: this.diskVersion }
  }

  async read(profile: string, name: 'editor_context' | 'workspace_read' | 'diagnostics_list', path?: string, ref?: string) {
    const doc = this.doc
    const result = name === 'workspace_read' ? this.disk : name === 'editor_context' ? this.draft : this.diagnostics
    if (!doc || !result || (path && path !== doc.relative) || (ref && ref !== this.contextRef))
      throw new ApplicationError('PERMISSION_DENIED', '未共享该上下文')
    const disk = await window.api.bridge.readSource(profile, doc.root, doc.relative)
    if (!disk || doc.model.isDisposed() || paths.get(doc.model) !== doc.path || doc.model.getVersionId() !== this.modelVersion)
      throw new ApplicationError('VERSION_CONFLICT', '授权文档已关闭、移动或更改')
    if (disk.version !== this.diskVersion) throw new ApplicationError('VERSION_CONFLICT', '磁盘文件已在外部修改，请重新共享')
    return result
  }
}

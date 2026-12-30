import { app, type WebContents } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createMessageConnection, StreamMessageReader, StreamMessageWriter, CancellationTokenSource } from 'vscode-jsonrpc/node'
import { IPC } from '../shared/ipc'
import type { Diagnostic, DocumentSymbol, SymbolInformation, Location, LocationLink } from 'vscode-languageserver-types'
import { checkLevels, type CheckLevel, type Diagnostics } from '../shared/language'
import type { CodeTarget, LanguageOperation, LanguageResult, LanguageStatus } from '../shared/language'
import { resolveSdkPackageRoot, resolveSelectedPython } from './pythonEnv'

const uri = (path: string) => pathToFileURL(path).href

type Publication = { uri: string; version?: number; diagnostics: Diagnostic[] }

function connect(root: string, level: CheckLevel, publish: (data: Publication) => void, failed: (reason: string) => void) {
  const sdk = resolveSdkPackageRoot()
  const python = resolveSelectedPython(sdk)
  if (!python || !existsSync(python)) throw new Error('请在设置中选择 Python 解释器')
  const server = app.isPackaged
    ? join(process.resourcesPath, 'pyright/langserver.index.js')
    : join(app.getAppPath(), 'node_modules/pyright/langserver.index.js')
  if (!existsSync(server)) throw new Error('缺少 Pyright 服务文件')
  const child = spawn(process.execPath, [server, '--stdio'], {
    cwd: root, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  })
  const reader = new StreamMessageReader(child.stdout)
  // A restart can interrupt a large diagnostic frame. The optional partial-message
  // progress timer in vscode-jsonrpc 8 reschedules after disposal; we never use it.
  reader.partialMessageTimeout = 0
  const rpc = createMessageConnection(reader, new StreamMessageWriter(child.stdin))
  let detail = ''
  child.stderr.on('data', chunk => { detail = (detail + chunk).slice(-512) })
  child.on('error', err => failed(err.message))
  child.on('exit', code => failed(detail || 'Pyright 已退出 (' + code + ')'))
  rpc.onClose(() => failed(detail || 'Pyright 连接中断'))
  const analysis = { extraPaths: sdk ? [sdk] : [], diagnosticMode: 'workspace', typeCheckingMode: level,
    autoImportCompletions: true, // Installed course attachments can be older than the SDK. Check them when opened,
    // and always check the extracted copies under indicators/.
    exclude: ['courses/*/examples', '**/.venv', '**/venv', '**/__pycache__', '**/node_modules', '**/.hivelogic'] }
  const settings: Record<string, unknown> = { python: { pythonPath: python, analysis }, 'python.analysis': analysis, pyright: {} }
  rpc.onRequest('workspace/configuration', ({ items }: { items: { section: string }[] }) =>
    items.map(item => settings[item.section] ?? null))
  rpc.onNotification('textDocument/publishDiagnostics', publish)
  rpc.listen()
  const requests = new Map<string, CancellationTokenSource>()
  async function request<T = LanguageResult>(method: string, params: object) {
    requests.get(method)?.cancel()
    const token = new CancellationTokenSource()
    requests.set(method, token)
    const timer = setTimeout(() => token.cancel(), 10000)
    try {
      return await rpc.sendRequest<T>(method, params, token.token)
    } catch (error) {
      if (!token.token.isCancellationRequested) throw error
      return null
    } finally {
      clearTimeout(timer)
      if (requests.get(method) === token) requests.delete(method)
      token.dispose()
    }
  }
  const initialize = async () => {
    await rpc.sendRequest('initialize', {
      processId: process.pid, rootUri: uri(root), workspaceFolders: [{ uri: uri(root), name: 'HiveLogic' }],
      capabilities: { workspace: { configuration: true }, textDocument: {
        documentSymbol: { hierarchicalDocumentSymbolSupport: true },
        definition: { linkSupport: true },
        hover: { contentFormat: ['markdown'] },
        completion: { completionItem: { documentationFormat: ['markdown'], snippetSupport: true } },
        signatureHelp: { signatureInformation: { parameterInformation: { labelOffsetSupport: true } } }
      } }
    })
    await rpc.sendNotification('initialized', {})
  }
  return {
    initialize, request,
    notify: (method: string, params: object) => rpc.sendNotification(method, params),
    close() { rpc.dispose(); child.kill() }
  }
}

export function createLanguageSession(root: string, sender: WebContents) {
  const texts = new Map<string, string>()
  const sdk = resolveSdkPackageRoot()
  const roots = sdk ? [root, join(sdk, 'hivelogic')] : [root]
  // Pyright returns lower-case Windows drives, even for upper-case didOpen URIs.
  function sourcePath(url: string) {
    const path = fileURLToPath(url)
    if (process.platform !== 'win32') return path
    const key = path.toLowerCase()
    for (const open of texts.keys()) {
      if (open.replaceAll('/', '\\').toLowerCase() === key) return open
    }
    for (const dir of roots) {
      const rel = relative(dir, path)
      if (!isAbsolute(rel) && !rel.startsWith('..')) return join(dir, rel)
    }
    return path
  }
  function allowed(path: string) {
    return isAbsolute(path) && /\.pyi?$/i.test(path) && roots.some(dir => {
      const rel = relative(dir, path)
      return !isAbsolute(rel) && !/^\.\.([/\\]|$)/.test(rel)
    })
  }
  let service: ReturnType<typeof connect> | undefined
  let ready = false
  let error = false
  let version = 0
  let timer: NodeJS.Timeout | undefined
  let level: CheckLevel = 'basic'
  const versions = new Map<string, number>()
  const revisions = new Map<string, number>()
  const visible = new Set<string>()
  function publish(data: Publication) {
    if (!data.uri.startsWith('file:') || sender.isDestroyed()) return
    const path = sourcePath(data.uri)
    const rel = relative(root, path)
    if (isAbsolute(rel) || rel.split(/[/\\]/).some(part =>
      part.startsWith('.') || part === '__pycache__' || part === 'node_modules' || part === 'venv') ||
      !/\.pyi?$/i.test(path)) return
    if (data.version != null && versions.get(path) !== data.version) return
    const problems = data.diagnostics.map(d => ({
      path, line: d.range.start.line + 1, column: d.range.start.character + 1,
      endLine: d.range.end.line + 1, endColumn: d.range.end.character + 1,
      severity: d.severity ?? 1, code: d.code == null ? undefined : String(d.code), message: d.message
    })).sort((a, b) => a.line - b.line || a.column - b.column || a.severity - b.severity)
    if (problems.length) visible.add(path)
    else if (!visible.delete(path)) return
    sender.send(IPC.diagnostics, { root, path, revision: revisions.get(path), problems } satisfies Diagnostics)
  }
  const report = (state: LanguageStatus['state'], message?: string) => {
    if (!sender.isDestroyed()) sender.send(IPC.languageStatus, { root, state, message })
  }
  function stop() {
    versions.clear()
    visible.clear()
    clearTimeout(timer)
    const old = service
    service = undefined
    ready = false
    old?.close()
  }
  function sync(path: string, text: string | null, existed: boolean) {
    const textDocument = { uri: uri(path), version: ++version }
    if (text === null) {
      versions.delete(path)
      return service?.notify('textDocument/didClose', { textDocument })
    }
    versions.set(path, version)
    if (existed) return service?.notify('textDocument/didChange', { textDocument, contentChanges: [{ text }] })
    return service?.notify('textDocument/didOpen', { textDocument: { ...textDocument, languageId: 'python', text } })
  }
  function start() {
    stop()
    error = false
    report('starting')
    try {
      const current = connect(root, level, data => {
        if (current === service) publish(data)
      }, fail)
      service = current
      function fail(message: string) {
        if (service !== current) return
        stop()
        error = true
        report('error', message)
      }
      timer = setTimeout(() => fail('Pyright 启动超时'), 20000)
      void current.initialize().then(async () => {
        if (service !== current) return
        clearTimeout(timer)
        const sent = Array.from(texts, ([path, text]) => sync(path, text, false))
        ready = true
        await Promise.all(sent)
        if (service === current) report('ready')
      }).catch(err => fail(String(err)))
    } catch (err) {
      error = true
      report('error', String(err))
    }
  }
  async function handle(op: LanguageOperation): Promise<LanguageResult> {
    if (op.kind === 'configure') {
      if (Object.hasOwn(checkLevels, op.level)) {
        level = op.level
        start()
      }
      return null
    }
    if (op.kind === 'retry') { start(); return null }
    if (!allowed(op.path)) return null
    if (op.kind === 'sync') {
      const existed = texts.has(op.path)
      if (op.text === null) texts.delete(op.path)
      else texts.set(op.path, op.text)
      if (op.revision != null && op.text !== null) revisions.set(op.path, op.revision)
      else revisions.delete(op.path)
      if (!service && !error && texts.size) start()
      if (ready && (existed || op.text !== null)) await sync(op.path, op.text, existed)
      return null
    }
    if (!service || !ready) return null
    if (op.kind === 'disk') {
      const exists = existsSync(op.path)
      if (!exists) publish({ uri: uri(op.path), diagnostics: [] })
      // A Created notification invalidates Pyright's unresolved-import cache.
      const type = !exists ? 3 : op.created ? 1 : 2
      await service.notify('workspace/didChangeWatchedFiles', { changes: [{ uri: uri(op.path), type }] })
      return null
    }
    if (!texts.has(op.path)) return null
    if (op.kind === 'resolve') return service.request('completionItem/resolve', op.item)
    const textDocument = { uri: uri(op.path) }
    if (op.kind === 'definition' || op.kind === 'references' || op.kind === 'documentSymbol') {
      const targets: CodeTarget[] = []
      const add = (location: Location, symbol?: string) => {
        if (!location.uri.startsWith('file:')) return
        const path = sourcePath(location.uri)
        if (!allowed(path)) return
        const { start, end } = location.range
        targets.push({ path, symbol, line: start.line + 1, column: start.character + 1,
          length: start.line === end.line ? end.character - start.character : 0 })
      }
      if (op.kind === 'documentSymbol') {
        const symbols = await service.request<(DocumentSymbol | SymbolInformation)[]>('textDocument/documentSymbol', { textDocument })
        const visit = (symbol: DocumentSymbol | SymbolInformation, prefix = '') => {
          if ('location' in symbol) add(symbol.location, symbol.name)
          else {
            add({ uri: textDocument.uri, range: symbol.selectionRange }, prefix + symbol.name)
            for (const child of symbol.children ?? []) visit(child, prefix + symbol.name + '.')
          }
        }
        for (const symbol of symbols ?? []) visit(symbol)
      } else {
        const locations = await service.request<Location | (Location | LocationLink)[]>('textDocument/' + op.kind, {
          textDocument, position: op.position,
          context: op.kind === 'references' ? { includeDeclaration: true } : undefined
        })
        for (const item of Array.isArray(locations) ? locations : locations ? [locations] : []) {
          add('targetUri' in item ? { uri: item.targetUri, range: item.targetSelectionRange } : item)
        }
      }
      return { targets }
    }
    if (!['completion', 'hover', 'signatureHelp'].includes(op.kind)) return null
    return service.request('textDocument/' + op.kind, { textDocument: { uri: uri(op.path) }, position: op.position })
  }
  return { root, sender, handle, stop, start }
}

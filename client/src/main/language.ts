import { app, type WebContents } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createMessageConnection, StreamMessageReader, StreamMessageWriter, CancellationTokenSource } from 'vscode-jsonrpc/node'
import { IPC } from '../shared/ipc'
import type { LanguageOperation, LanguageResult, LanguageStatus } from '../shared/language'
import { resolveSdkPackageRoot, resolveSelectedPython } from './pythonEnv'

const uri = (path: string) => pathToFileURL(path).href

function connect(root: string, failed: (reason: string) => void) {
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
  const rpc = createMessageConnection(new StreamMessageReader(child.stdout), new StreamMessageWriter(child.stdin))
  let detail = ''
  child.stderr.on('data', chunk => { detail = (detail + chunk).slice(-512) })
  child.on('error', err => failed(err.message))
  child.on('exit', code => failed(detail || 'Pyright 已退出 (' + code + ')'))
  rpc.onClose(() => failed(detail || 'Pyright 连接中断'))
  const analysis = { extraPaths: sdk ? [sdk] : [], diagnosticMode: 'workspace', typeCheckingMode: 'basic',
    autoImportCompletions: true, exclude: ['**/.venv', '**/__pycache__'] }
  const settings: Record<string, unknown> = { python: { pythonPath: python, analysis }, 'python.analysis': analysis, pyright: {} }
  rpc.onRequest('workspace/configuration', ({ items }: { items: { section: string }[] }) =>
    items.map(item => settings[item.section] ?? null))
  rpc.listen()
  const requests = new Map<string, CancellationTokenSource>()
  async function request(method: string, params: object) {
    requests.get(method)?.cancel()
    const token = new CancellationTokenSource()
    requests.set(method, token)
    const timer = setTimeout(() => token.cancel(), 10000)
    try {
      return await rpc.sendRequest<LanguageResult>(method, params, token.token)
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
  let service: ReturnType<typeof connect> | undefined
  let ready = false
  let error = false
  let version = 0
  let timer: NodeJS.Timeout | undefined
  let idle: NodeJS.Timeout | undefined
  const report = (state: LanguageStatus['state'], message?: string) => {
    if (!sender.isDestroyed()) sender.send(IPC.languageStatus, { root, state, message })
  }
  function stop() {
    clearTimeout(idle)
    clearTimeout(timer)
    const old = service
    service = undefined
    ready = false
    old?.close()
  }
  function sync(path: string, text: string | null, existed: boolean) {
    const textDocument = { uri: uri(path), version: ++version }
    if (text === null) return service?.notify('textDocument/didClose', { textDocument })
    if (existed) return service?.notify('textDocument/didChange', { textDocument, contentChanges: [{ text }] })
    return service?.notify('textDocument/didOpen', { textDocument: { ...textDocument, languageId: 'python', text } })
  }
  function start() {
    stop()
    error = false
    if (!texts.size) return report('idle')
    report('starting')
    try {
      const current = connect(root, fail)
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
    if (op.kind === 'retry') { start(); return null }
    const rel = relative(root, op.path)
    if (!isAbsolute(op.path) || isAbsolute(rel) || /^\.\.([/\\]|$)/.test(rel) || !/\.pyi?$/i.test(rel)) return null
    if (op.kind === 'sync') {
      const existed = texts.has(op.path)
      if (op.text === null) texts.delete(op.path)
      else texts.set(op.path, op.text)
      // Preview replacement and rename can briefly leave no Python models.
      clearTimeout(idle)
      if (!texts.size) {
        idle = setTimeout(() => {
          stop()
          error = false
          report('idle')
        }, 15000)
      } else if (!service && !error) start()
      if (ready && (existed || op.text !== null)) await sync(op.path, op.text, existed)
      return null
    }
    if (!service || !ready) return null
    if (op.kind === 'disk') {
      await service.notify('workspace/didChangeWatchedFiles', { changes: [{ uri: uri(op.path), type: existsSync(op.path) ? 2 : 3 }] })
      return null
    }
    if (!texts.has(op.path)) return null
    if (op.kind === 'resolve') return service.request('completionItem/resolve', op.item)
    if (!['completion', 'hover', 'signatureHelp'].includes(op.kind)) return null
    return service.request('textDocument/' + op.kind, { textDocument: { uri: uri(op.path) }, position: op.position })
  }
  return { root, sender, handle, stop, start }
}

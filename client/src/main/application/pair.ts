import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { z } from 'zod'
import { tools, version, type Tool, type Result } from '../../shared/application/contract'
import type { PairState, Request } from '../../shared/application/bridge'
import { directory, endpoint, limit, receive, windowsAcl } from '../../shared/application/socket'

const hello = z.strictObject({ version: z.literal(version), token: z.uuid() })
const invoke = z.strictObject({ name: z.enum(Object.keys(tools) as [Tool, ...Tool[]]), args: z.unknown(), protocol: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })
const failure = (code: string) => ({ ok: false, error: { code, message: code, retryable: false } })

export function pair(dispatch: (request: Request) => Promise<Result<Tool>>,
  notify: (state: PairState | null) => void, lifetime = 300000, timeout = 5000) {
  const profile = randomUUID()
  const token = randomUUID()
  const dir = directory(profile)
  const pipe = process.platform === 'win32' ? randomUUID() : undefined
  const state: PairState = { profile, connected: false, locate: false, open: false, annotate: false, indicators: false,
    reports: false, disk: false, draft: false, diagnostics: false, write: false, execute: false, expires: Date.now() + lifetime, recent: [] }
  const peers = new Set<Socket>()
  let closed = false
  let busy = false
  let client: Socket | undefined
  const receipts = new Map<string, { args: string; reply: unknown }>()
  const server = createServer(socket => {
    if (closed || peers.size >= 4) return void socket.destroy()
    peers.add(socket)
    socket.on('error', () => socket.destroy())
    socket.once('close', () => {
      peers.delete(socket)
      if (client === socket) close()
    })
    socket.setTimeout(timeout, () => socket.destroy())
    receive(socket, 4096, frame => {
      if (!expiry) return void socket.destroy()
      if (closed || Date.now() >= state.expires) return close()
      if (socket !== client) {
        const auth = hello.safeParse(frame)
        if (client || !auth.success || auth.data.token !== token) return void socket.destroy()
        client = socket
        state.connected = true
        socket.setTimeout(0)
        try { rmSync(dir + '/ticket') } catch { return close() }
        notify(state)
        socket.write('{"paired":true}\n')
        return
      }
      const call = invoke.safeParse(frame)
      if (!call.success || busy) return close()
      if (!state.recent.length && call.data.protocol) state.recent.push('MCP ' + call.data.protocol)
      busy = true
      void run(call.data.name, call.data.args).catch(close).finally(() => { busy = false })
    })
  })

  async function run(name: Tool, raw: unknown) {
    const start = Date.now()
    const tool = tools[name]
    const parsed = tool.input.safeParse(raw)
    function send(result: unknown, outcome: string, reference = '') {
      if (closed || Date.now() >= state.expires) return close()
      let line = JSON.stringify(result)
      if (Buffer.byteLength(line) > limit) {
        outcome = 'LIMIT_EXCEEDED'
        line = JSON.stringify(failure(outcome))
      }
      state.recent = [...state.recent.slice(-15), [name, outcome, Date.now() - start + 'ms',
        Buffer.byteLength(line) + 'B', reference].filter(Boolean).join(' ')]
      notify(state)
      client?.write(line + '\n')
    }
    function reject(code: string) { send(failure(code), code) }
    if (!parsed.success) return reject('INVALID_ARGUMENT')
    const args = parsed.data
    const permission = tool.permission
    const key = JSON.stringify([name, args])
    const requestId = 'requestId' in args ? args.requestId : undefined
    const receipt = requestId && receipts.get(requestId)
    if (receipt) {
      if (receipt.args !== key) return reject('REQUEST_CONFLICT')
      return send(receipt.reply, 'REPLAY')
    }
    if (name === 'workspace_patch' && 'action' in args && args.action === 'apply' && !state.write)
      return reject('PERMISSION_DENIED')
    if (name === 'study_locate' && !state.reports) return reject('PERMISSION_DENIED')
    if (permission !== 'read' && !state[permission]) return reject('PERMISSION_DENIED')
    if (requestId && receipts.size >= 1024) return reject('LIMIT_EXCEEDED')
    const deadline = Math.min(state.expires, start + timeout)
    let timer: NodeJS.Timeout | undefined
    try {
      const result = await Promise.race([
        dispatch({ id: randomUUID(), profile, deadline, name, args }),
        new Promise<never>((_, fail) => { timer = setTimeout(fail, deadline - start) })
      ])
      if (closed) return
      if (!result.ok) return send(result, result.error.code)
      const data = tool.output.parse(result.data)
      if ('permissions' in data) {
        data.permissions = ['read']
        for (const key of ['locate','open','annotate','indicators','reports','disk','draft','diagnostics','write','execute'] as const)
          if (state[key]) data.permissions.push(key)
      }
      const reply = { ok: true, data, requestId: result.requestId }
      if (permission === 'locate' || permission === 'open') state[permission] = false
      if (requestId) receipts.set(requestId, { args: key, reply })
      const reference = 'runId' in data ? 'run ' + data.runId + ' ' + data.status
        : 'changeId' in data ? 'copy ' + data.changeId + ' ' + data.phase : ''
      send(reply, 'OK', reference)
    } catch {
      reject('TIMEOUT')
      close()
    } finally { clearTimeout(timer) }
  }

  function close() {
    if (closed) return
    closed = true
    clearTimeout(expiry)
    receipts.clear()
    server.close()
    for (const peer of peers) peer.destroy()
    // A locked ticket must never prevent revocation or stop job teardown.
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 2 }) }
    catch { console.warn('Temporary MCP pairing cleanup failed') }
    notify(null)
  }
  mkdirSync(dir, { mode: 0o700 })
  let expiry: NodeJS.Timeout | undefined
  server.on('error', close)
  async function publish() {
    if (pipe) await windowsAcl(dir, true, pipe)
    if (closed) return
    state.expires = Date.now() + lifetime
    expiry = setTimeout(close, lifetime)
    writeFileSync(dir + '/ticket', JSON.stringify({ token, expires: state.expires, pipe }), { mode: 0o600, flag: 'wx' })
    notify(state)
  }
  server.listen(endpoint(profile, pipe), () => { void publish().catch(close) })
  return { profile, close, grant(key: 'locate' | 'open' | 'annotate' | 'indicators' | 'reports' | 'disk' | 'draft' | 'diagnostics' | 'write' | 'execute' = 'locate') {
    if (!expiry || closed || busy || state[key] || Date.now() >= state.expires) return false
    state[key] = true
    notify(state)
    return true
  } }
}

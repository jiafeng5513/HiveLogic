// 20.1 transport experiment only. No Electron, user configuration, or workspace data.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { createConnection, createServer } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'

async function client(path) {
  const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
  const { value: token } = await lines.next()
  const connect = async () => {
    const socket = createConnection(path)
    await once(socket, 'connect')
    socket.write(token + '\n')
    return socket
  }
  const socket = await connect()
  const [message] = await once(socket, 'data')
  assert.equal(message.toString(), 'paired')
  const closed = once(socket, 'end')
  console.log('ready')
  await closed
  const replay = await connect()
  const [response] = await once(replay, 'data')
  assert.equal(response.toString(), 'denied')
  replay.destroy()
  console.log('revoked')
}

async function probe() {
  const dir = process.platform === 'win32' ? null : await mkdtemp('/tmp/hl-app-')
  const path = dir ? join(dir, 'probe.sock') : '\\\\.\\pipe\\hl-probe-' + randomUUID()
  const token = randomUUID()
  let active
  let used = false
  const server = createServer(socket => {
    const reader = createInterface({ input: socket })
    reader.once('line', value => {
      reader.close()
      if (used || value !== token) return socket.end('denied')
      used = true
      active = socket
      socket.write('paired')
    })
  })
  let child
  try {
    if (dir) assert.equal((await stat(dir)).mode & 0o077, 0)
    server.listen(path)
    await once(server, 'listening')
    child = spawn(process.execPath, [process.argv[1], '--client', path], {
      stdio: ['pipe', 'pipe', 'inherit'], env: {}, timeout: 5000
    })
    const done = once(child, 'exit')
    child.stdin.end(token + '\n')
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    assert.equal((await lines.next()).value, 'ready')
    active.destroy()
    assert.equal((await lines.next()).value, 'revoked')
    assert.equal((await done)[0], 0)
    console.log(dir ? 'Unix socket' : 'Windows named pipe', 'OK: Node child, revoke, reject replay')
  } finally {
    if (child && child.exitCode === null) child.kill()
    active?.destroy()
    server.close()
    if (dir) await rm(dir, { force: true, recursive: true })
  }
}

if (process.argv[2] === '--client') await client(process.argv[3])
else await probe()

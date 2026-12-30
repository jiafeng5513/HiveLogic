// Standalone plan 16.4 probe. Never run user scripts or write to the real workspace.
import assert from 'node:assert/strict'
import { execFileSync, fork } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, readdirSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import rpc from 'vscode-jsonrpc/node.js'

const require = createRequire(import.meta.url)
const repo = fileURLToPath(new URL('../../', import.meta.url))
const sdk = join(repo, 'sdk')
const python = resolve(process.env.HIVELOGIC_PYTHON || join(sdk, '.venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'))
const uri = path => pathToFileURL(path).href
const localPath = url => fileURLToPath(url).replace(/^[a-z]:/, drive => drive.toUpperCase())
const diagnosticKey = url => process.platform === 'win32' ? uri(localPath(url)).toLowerCase() : url
const now = () => performance.now()
const library = 'library/sample.py'
const caller = 'strategy.py'
const source = 'from library.sample import sample\nvalue = sample()\n'
const algorithm = type => 'def sample() -> ' + type + ': ...\n'

if (process.argv[2] === '--stdio') {
  // Separate IPC channel for memory samples. stdout is exclusively LSP.
  setInterval(() => process.send?.(process.memoryUsage.rss()), 50).unref()
  require('pyright/langserver.index.js')
} else {
  if (process.argv.includes('--scale')) await scale()
  else await run()
}

async function within(promise, message) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), 20000)
    })])
  } finally { clearTimeout(timer) }
}

async function session(root, buffers, check, level = 'basic') {
  const start = now()
  const child = fork(fileURLToPath(import.meta.url), ['--stdio'], {
    cwd: root, stdio: ['pipe', 'pipe', 'inherit', 'ipc'], execArgv: []
  })
  let rss = 0, current = 0
  child.on('message', bytes => { current = bytes; rss = Math.max(rss, bytes) })
  const exited = once(child, 'exit')
  const reader = new rpc.StreamMessageReader(child.stdout)
  reader.partialMessageTimeout = 0
  const conn = rpc.createMessageConnection(reader,
    new rpc.StreamMessageWriter(child.stdin))
  const request = (method, params) => within(conn.sendRequest(method, params), method)
  const notify = (method, params) => conn.sendNotification(method, params)
  const document = path => ({ uri: uri(join(root, path)) })
  const diagnostics = new Map()
  const analysis = { extraPaths: [sdk], diagnosticMode: 'workspace', typeCheckingMode: level,
    exclude: ['courses/*/examples', '**/.venv', '**/venv', '**/__pycache__', '**/node_modules', '**/.hivelogic'] }
  const settings = { python: { pythonPath: python, analysis }, 'python.analysis': analysis, pyright: {} }
  conn.onRequest('workspace/configuration', ({ items }) => items.map(i => settings[i.section] ?? null))
  conn.onNotification('textDocument/publishDiagnostics', result => diagnostics.set(diagnosticKey(result.uri), result.diagnostics))
  conn.onNotification('window/logMessage', m => { if (m.type === 1) console.error(m.message) })
  conn.listen()
  let version = 0
  async function change(path, text) {
    buffers.set(path, text)
    await notify('textDocument/didChange', {
      textDocument: { ...document(path), version: ++version }, contentChanges: [{ text }]
    })
  }
  const query = (method, path, line, character) => request('textDocument/' + method, {
    textDocument: document(path), position: { line, character }
  })
  async function expectType(type) {
    const result = await query('hover', caller, 1, 10)
    assert.match(result?.contents?.value ?? '', new RegExp('-> ' + type + '\\b'))
  }
  async function expectDiagnostics(path, code) {
    const key = diagnosticKey(document(path).uri)
    const until = now() + 15000
    const matches = () => {
      const result = diagnostics.get(key)?.filter(d => d.severity === 1)
      return code ? result?.some(d => d.code === code) : result?.length === 0
    }
    while (!matches() && now() < until) await sleep(40)
    assert.ok(diagnostics.has(key), 'No diagnostics for ' + path)
    const errors = diagnostics.get(key).filter(d => d.severity === 1)
    if (code) assert.ok(errors.some(d => d.code === code), JSON.stringify(errors))
    else assert.deepEqual(errors, [])
  }
  try {
    await request('initialize', {
      processId: process.pid, rootUri: uri(root), workspaceFolders: [{ uri: uri(root), name: 'probe' }],
      capabilities: { workspace: { configuration: true }, textDocument: { hover: { contentFormat: ['markdown'] } } }
    })
    const init = now() - start
    await notify('initialized', {})
    for (const [path, text] of buffers) {
      await notify('textDocument/didOpen', {
        textDocument: { ...document(path), version: ++version, languageId: 'python', text }
      })
    }
    await check({ query, change, expectType, expectDiagnostics, child, exited, diagnostics, start, memory: () => Math.round(current / 2 ** 20),
      ready: () => console.log('initialize / first typed hover (ms)', Math.round(init), Math.round(now() - start)) })
    if (child.exitCode === null && !child.signalCode) {
      await request('shutdown', null)
      await notify('exit')
      await within(exited, 'exit')
    }
    assert.ok(rss > 0)
    console.log('peak sampled RSS (MiB)', Math.round(rss / 2 ** 20))
  } finally {
    conn.dispose()
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    await exited
  }
}

async function run() {
  const numpy = execFileSync(python, ['-c', 'import numpy; print(numpy.__file__)'], { encoding: 'utf8' }).trim()
  console.log(process.platform, process.arch, process.version, 'Pyright', require('pyright/package.json').version, python)
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'HiveLogic 语言-')))
  const a = join(temp, 'A'), b = join(temp, 'B')
  try {
    for (const root of [a, b]) {
      mkdirSync(join(root, 'library'), { recursive: true })
      writeFileSync(join(root, library), algorithm(root === a ? 'int' : 'bytes'))
      writeFileSync(join(root, caller), source)
    }
    copyFileSync(join(repo, 'workspace/library/patterns.py'), join(a, 'library/patterns.py'))
    copyFileSync(join(sdk, 'tests/typing/authoring_types.py'), join(a, 'contract.py'))
    writeFileSync(join(a, 'dependency.py'), 'import numpy\n')
    writeFileSync(join(a, 'consumer.py'), 'from library.sample import sample\nx: int = sample()\n')
    writeFileSync(join(b, 'isolated.py'), 'from library.patterns import valid_breakout\n')
    const buffers = new Map([[library, algorithm('int')], [caller, source], ['dependency.py', 'import numpy\n']])
    await session(a, buffers, async service => {
      await service.expectType('int')
      service.ready()
      const defs = await service.query('definition', 'dependency.py', 0, 9)
      assert.ok(defs?.some(d => localPath(d.uri).replace(/\.pyi$/, '.py') === numpy), JSON.stringify(defs))
      await service.expectDiagnostics('contract.py')
      await service.expectDiagnostics('consumer.py')
      const times = []
      for (let i = 0; i < 21; i++) {
        const type = i % 2 ? 'int' : 'str'
        const t = now()
        await service.change(library, algorithm(type))
        await service.expectType(type)
        times.push(now() - t)
      }
      times.sort((x, y) => x - y)
      console.log('21 changes to typed hover p50/p95 (ms)', times[10].toFixed(1), times[19].toFixed(1))
      assert.equal(readFileSync(join(a, library), 'utf8'), algorithm('int'))
      await service.expectDiagnostics('consumer.py', 'reportAssignmentType')
      const disconnected = once(service.child.stdout, 'end')
      service.child.kill('SIGKILL')
      await within(disconnected, 'LSP transport close')
      await within(service.exited, 'forced exit')
    })
    // Editing and saving remain owned by the client while the service is down.
    buffers.set(caller, source + '# offline edit\n')
    writeFileSync(join(a, caller), buffers.get(caller))
    assert.equal(readFileSync(join(a, caller), 'utf8'), buffers.get(caller))
    await session(a, buffers, async service => {
      await service.expectType('str')
      service.ready()
      await service.expectDiagnostics('consumer.py', 'reportAssignmentType')
      await service.change(library, algorithm('int'))
      await service.expectDiagnostics('consumer.py')
    })
    await session(b, new Map([[caller, source]]), async service => {
      await service.expectType('bytes')
      service.ready()
      await service.expectDiagnostics(caller)
      await service.expectDiagnostics('isolated.py', 'reportMissingImports')
      const defs = await service.query('definition', caller, 1, 10)
      assert.ok(defs?.some(d => diagnosticKey(d.uri) === diagnosticKey(uri(join(b, library)))), JSON.stringify(defs))
      // Pyright may also publish empty diagnostics for its bundled stdlib stubs.
      for (const key of service.diagnostics.keys()) assert.ok(!key.startsWith(diagnosticKey(uri(a)) + '/'), key)
    })
    // Check every supplied example as personal code. A stale, unopened course
    // must not pollute the workspace, while errors in indicators remain visible.
    const study = join(temp, 'study')
    const examples = []
    for (const id of ['candlestick-basics', 'hivelogic-research']) {
      const dir = join(repo, 'courses', id, 'examples')
      mkdirSync(join(study, 'indicators', id), { recursive: true })
      for (const file of readdirSync(dir).filter(name => name.endsWith('.py'))) {
        const dest = join('indicators', id, file)
        copyFileSync(join(dir, file), join(study, dest))
        examples.push(dest)
      }
    }
    const stale = 'courses/old/examples/old.py'
    const broken = 'indicators/broken.py'
    const invalid = 'x: int = "wrong"\n'
    mkdirSync(join(study, 'courses/old/examples'), { recursive: true })
    writeFileSync(join(study, stale), invalid)
    writeFileSync(join(study, broken), invalid)
    await session(study, new Map(), async service => {
      await service.expectDiagnostics(broken, 'reportAssignmentType')
      for (const example of examples) await service.expectDiagnostics(example)
      assert.ok(!service.diagnostics.get(diagnosticKey(uri(join(study, stale))))?.length)
    })
    await session(study, new Map([[stale, invalid]]), service =>
      service.expectDiagnostics(stale, 'reportAssignmentType'))
    console.log('PASS: course examples, stale attachments, personal diagnostics', examples.length)
    for (const level of ['basic', 'standard', 'strict']) {
      const draft = '\n\n\n' + algorithm('int')
      await session(a, new Map([[library, draft], [caller, source + 'sample(42)\nvalue.missing_member\n']]), async service => {
        await service.expectDiagnostics(caller, 'reportCallIssue')
        await service.expectDiagnostics(caller, 'reportAttributeAccessIssue')
        const defs = await service.query('definition', caller, 1, 10)
        assert.ok(defs.some(d => diagnosticKey(d.uri) === diagnosticKey(uri(join(a, library))) && d.range.start.line === 3))
        console.log(level, 'PASS: incorrect argument, missing member and draft definition')
      }, level)
    }
    console.log('PASS: interpreter, SDK, draft, unopened caller, restart and workspace isolation')
  } finally { rmSync(temp, { recursive: true, force: true }) }
}

// Exercise actual dependency invalidation. Every consumer must independently
// report the deliberate error, then clear it after the library draft is fixed.
async function scale() {
  console.log(process.platform, process.arch, process.version, 'Pyright', require('pyright/package.json').version, python)
  for (const count of [10, 1000]) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'HiveLogic scale-')))
    try {
      mkdirSync(join(root, 'library'))
      const buffers = new Map([[library, algorithm('int')], [caller, source]])
      const files = Array.from({ length: count }, (_, i) => 'consumer_' + i + '.py')
      for (const file of files) {
        const text = 'from library.sample import sample\n\ndef compute() -> int:\n    return sample()\n'
        writeFileSync(join(root, file), text)
        if (buffers.size < 10) buffers.set(file, text)
      }
      for (const [file, text] of buffers) writeFileSync(join(root, file), text)
      console.log(count + 2, 'files,', buffers.size, 'open')
      await session(root, buffers, async service => {
        await service.expectType('int')
        service.ready()
        const keys = files.map(file => diagnosticKey(uri(join(root, file))))
        async function converge(error) {
          const start = now()
          const matched = key => service.diagnostics.get(key)?.some(d => d.severity === 1) === error
          while (!keys.every(matched) && now() - start < 60000) await sleep(50)
          assert.equal(keys.filter(matched).length, count)
          return Math.round(now() - start)
        }
        await converge(false)
        console.log('all consumers checked (ms)', Math.round(now() - service.start))
        const samples = []
        const times = []
        for (let i = 0; i < 600; i++) {
          const type = i % 2 ? 'int' : 'str'
          const t = now()
          await service.change(library, algorithm(type))
          await service.expectType(type)
          times.push(now() - t)
          if (i % 100 === 99) samples.push(service.memory())
          await sleep(100)
        }
        times.sort((a, b) => a - b)
        console.log('600 edits to typed hover p50/p95/max (ms)', ...[299, 569, 599].map(i => times[i].toFixed(1)))
        console.log('RSS every 100 edits (MiB)', samples.join(', '))
        for (const type of ['str', 'int']) {
          service.diagnostics.clear()
          await service.change(library, algorithm(type))
          console.log('all consumers updated', type, '(ms)', await converge(type === 'str'))
        }
        assert.equal(readFileSync(join(root, library), 'utf8'), algorithm('int'))
      })
    } finally { rmSync(root, { recursive: true, force: true }) }
  }
}

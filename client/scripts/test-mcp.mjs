import test, { after } from 'node:test'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { once } from 'node:events'
import { createConnection } from 'node:net'
import { existsSync, readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const bundle = await build({ entryPoints: ['src/main/application/pair.ts'], bundle: true, write: false,
  platform: 'node', format: 'esm' })
const transport = await build({ entryPoints: ['src/shared/application/socket.ts'], bundle: true, write: false,
  platform: 'node', format: 'esm' })
const { directory, endpoint, windowsAcl, readTicket } = await import('data:text/javascript;base64,' + Buffer.from(transport.outputFiles[0].contents).toString('base64'))
const { pair } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const out = mkdtempSync(join(tmpdir(), 'hl-mcp-test-'))
after(() => rmSync(out, { recursive: true, force: true }))
const entry = join(out, 'index.cjs')
await build({ entryPoints: ['src/mcp/index.ts'], bundle: true, outfile: entry, platform: 'node', format: 'cjs' })
async function setup(t, dispatch, lifetime, timeout) {
  let ready, end, state
  const started = new Promise(resolve => { ready = resolve })
  const ended = new Promise(resolve => { end = resolve })
  const server = pair(dispatch, value => {
    state = value
    if (value) ready()
    else end()
  }, lifetime, timeout)
  t.after(server.close)
  await Promise.race([started, ended])
  assert.ok(state, 'pairing failed before ready')
  const dir = directory(server.profile)
  const { token, pipe } = JSON.parse(readFileSync(dir + '/ticket', 'utf8'))
  const args = [entry, '--profile', server.profile]
  async function connect() {
    const client = new Client({ name: 'probe', version: '1' })
    t.after(() => client.close())
    await client.connect(new StdioClientTransport({ command: process.execPath, args }))
    return client
  }
  return { server, dir, path: endpoint(server.profile, pipe), token, connect, args, ended, state: () => state }
}

test('stdio discovery, single use, denied writes, grant, replay, redaction and disconnect', async t => {
  let writes = 0
  const f = await setup(t, async ({ name }) => {
    if (name === 'chart_locate') {
      writes++
      return { ok: true, data: { chartRef: 'a', matchedTimeMs: 10, close: 110,
        visible: true, fixed: true, range: { from: 1, to: 12 }, previousRange: null } }
    }
    return { ok: true, data: { version: '0.1', instanceId: 'test', workspaceEpoch: 1,
      activeChartRef: 'a', permissions: ['read', 'locate'] } }
  })
  const client = await f.connect()
  assert.deepEqual((await client.listTools()).tools.map(t => t.name), ['workspace_patch','change_revert','indicator_run','study_run','run_get','run_cancel','app_context','chart_list','market_bars','chart_open','drawing_apply','drawing_clear','indicator_list','indicator_values','study_list','study_query','study_locate','workspace_read','editor_context','diagnostics_list','chart_locate'])
  assert.equal(existsSync(f.dir + '/ticket'), false)
  const retry = spawnSync(process.execPath, f.args, { encoding: 'utf8', timeout: 8000 })
  assert.equal(retry.status, 1)
  assert.ok(!retry.stderr.includes(f.token) && !retry.stderr.includes(f.dir) && !retry.stdout)
  const call = (name, args = {}) => client.callTool({ name, arguments: args }).then(r => r.structuredContent)
  assert.deepEqual((await call('app_context')).data.permissions, ['read'])
  const args = { requestId: 'private', chartRef: 'a', timeMs: 10, expectedRevision: 1, snapshotRef: 's' }
  assert.equal((await call('chart_locate', args)).error.code, 'PERMISSION_DENIED')
  assert.equal((await call('market_bars', { path: 'x' })).error.code, 'INVALID_ARGUMENT')
  const report = { reportRef: 'private', version: 'v1' }
  for (const [name, input] of [
    ['study_list', {}], ['study_query', { ...report, table: 'decisions' }],
    ['study_locate', { ...report, chartRef: 'a', expectedRevision: 1, requestId: 'move', signalTimeMs: 10, target: 'signal' }],
    ['workspace_read', {}], ['editor_context', {}], ['diagnostics_list', {}]
  ]) assert.equal((await call(name, input)).error.code, 'PERMISSION_DENIED', name)
  const patch = { requestId:'p', action:'preview', version:'v',find:'bad',replace:'good' }
  const apply = { requestId:'a', action:'apply', version:'v',changeId:'x' }
  const target = { requestId:'run', chartRef:'c', snapshotRef:'s', expectedRevision:1 }
  for (const [name, args] of [['workspace_patch', patch], ['workspace_patch',apply],
    ['change_revert',{requestId:'r',version:'v',changeId:'x'}], ['study_run',target],
    ['indicator_run',{...target,changeId:'x'}],['run_get',{runId:'x'}],['run_cancel',{runId:'x',requestId:'q'}]])
    assert.equal((await call(name,args)).error.code,'PERMISSION_DENIED',name)
  assert.ok(f.server.grant())
  assert.deepEqual((await call('app_context')).data.permissions, ['read', 'locate'])
  assert.ok((await call('chart_locate', args)).ok)
  assert.ok((await call('chart_locate', args)).ok)
  assert.equal(writes, 1)
  assert.equal((await call('chart_locate', { ...args, timeMs: 11 })).error.code, 'REQUEST_CONFLICT')
  assert.equal((await call('chart_locate', { ...args, requestId: 'new' })).error.code, 'PERMISSION_DENIED')
  assert.ok(!JSON.stringify(f.state()).includes('private'))
  await client.close()
  await f.ended
  assert.ok(!existsSync(f.dir))
})

if (process.platform === 'win32') test('Windows pipe grants only the current SID and disappears on revoke', async t => {
  const f = await setup(t, async () => {})
  assert.ok(f.path.startsWith('\\\\.\\pipe\\hivelogic-'))
  assert.ok(!f.path.includes(f.server.profile) && !f.path.includes(f.token))
  // Reopen after the provisioning handle was closed. Verify the actual listener,
  // not the in-memory descriptor used when publishing the ticket.
  const check = spawnSync(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      $pipe = [IO.Pipes.NamedPipeClientStream]::new('.', $env:HL_TEST_PIPE, 'InOut')
      try {
        $pipe.Connect(1500)
        $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
        $rules = $pipe.GetAccessControl().GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
        if ($rules.Count -ne 1 -or $rules[0].IdentityReference -ne $sid -or $rules[0].AccessControlType -ne 'Allow') { exit 1 }
      } finally { $pipe.Dispose() }
    `], { env: { ...process.env, HL_TEST_PIPE: f.path.split('\\').at(-1) }, windowsHide: true, timeout: 8000 })
  assert.equal(check.status, 0, check.stderr?.toString())
  f.server.close()
  await f.ended
  assert.ok(!existsSync(f.dir))
  const gone = createConnection(f.path)
  await assert.rejects(once(gone, 'connect'), { code: 'ENOENT' })
})

test('wrong version, silent peer, explicit revocation and stale profile', async t => {
  const f = await setup(t, async () => {}, 5000, 100)
  for (const message of [{ token: f.token, version: '9' }, null]) {
    const s = createConnection(f.path)
    await once(s, 'connect')
    if (message) s.write(JSON.stringify(message) + '\n')
    await once(s, 'close')
    assert.ok(!f.state().connected)
  }
  const client = await f.connect()
  const closed = new Promise(resolve => { client.onclose = resolve })
  f.server.close()
  await closed
  assert.ok(!existsSync(f.dir))
  assert.equal(spawnSync(process.execPath, f.args, { timeout: 8000 }).status, 1)
})

test('expiry and stalled application dispose sockets', async t => {
  const expired = await setup(t, async () => {}, 50)
  await expired.ended
  assert.ok(!existsSync(expired.dir))
  const f = await setup(t, () => new Promise(() => {}), 5000, 150)
  const client = await f.connect()
  await client.callTool({ name: 'app_context', arguments: {} }).catch(() => {})
  await f.ended
  assert.ok(!existsSync(f.dir))
})

test('cancelling an in-flight MCP request revokes the pairing', async t => {
  let sent
  const dispatched = new Promise(resolve => { sent = resolve })
  let finish
  const f = await setup(t, () => {
    sent()
    return new Promise(resolve => { finish = resolve })
  })
  const client = await f.connect()
  const controller = new AbortController()
  const result = client.callTool({ name: 'app_context', arguments: {} }, undefined, { signal: controller.signal })
  await dispatched
  controller.abort()
  await assert.rejects(result)
  await f.ended
  finish()
  assert.ok(!existsSync(f.dir))
})

test('a leaked alias does not redeem a second client, even with the consumed ticket', async t => {
  const f = await setup(t, async () => {})
  const client = await f.connect()
  const s = createConnection(f.path)
  await once(s, 'connect')
  s.write(JSON.stringify({ token: f.token, version: '0.1' }) + '\n')
  await once(s, 'close')
  assert.equal((await client.listTools()).tools.length, 21)
})

test('stale pairing files and unsafe permissions cannot revive an abandoned instance', async t => {
  const profile = randomUUID()
  const dir = directory(profile)
  mkdirSync(dir, { mode: 0o700 })
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const token = randomUUID()
  const pipe = process.platform === 'win32' ? randomUUID() : undefined
  if (pipe) await windowsAcl(dir, true)
  for (const [mode, expires] of [[0o600, 0], [0o644, Date.now() + 60000], [0o600, Date.now() + 60000]]) {
    rmSync(dir + '/ticket', { force: true })
    writeFileSync(dir + '/ticket', JSON.stringify({ token, expires, pipe }), { mode })
    if (pipe && mode === 0o644) {
      const grant = spawnSync(join(process.env.SystemRoot, 'System32', 'icacls.exe'),
        [join(dir, 'ticket'), '/grant', '*S-1-1-0:R'], { windowsHide: true })
      assert.equal(grant.status, 0)
    }
    if (!expires || mode === 0o644) await assert.rejects(readTicket(profile))
    else assert.equal((await readTicket(profile)).token, token)
    const result = spawnSync(process.execPath, [entry, '--profile', profile], { encoding: 'utf8', timeout: 8000 })
    assert.equal(result.status, 1)
    assert.ok(!result.stdout && !result.stderr.includes(token) && !result.stderr.includes(dir))
  }
})

test('sharing disk does not grant copy writes, and copy writes cannot start Python', async t => {
  const sent = []
  const f = await setup(t, async ({name,args}) => {
    sent.push(name)
    return {ok:true,data:{changeId:'x',version:'v',scope:'isolated-copy',path:'indicators/a.py',
      phase:args.action === 'preview' ? 'preview' : 'applied'}}
  })
  const client = await f.connect()
  const call = async(name,args) => (await client.callTool({name,arguments:args})).structuredContent
  const patch = {action:'apply',changeId:'x',version:'v',requestId:'app'}
  const run = {chartRef:'a',expectedRevision:1,snapshotRef:'s',changeId:'x',length:20,requestId:'run'}
  assert.ok(f.server.grant('disk'))
  assert.ok((await call('workspace_patch',{action:'preview',find:'bad',replace:'ok',version:'v',requestId:'p'})).ok)
  assert.equal((await call('workspace_patch',patch)).error.code,'PERMISSION_DENIED')
  assert.ok(f.server.grant('write'))
  assert.ok((await call('workspace_patch',patch)).ok)
  assert.equal((await call('indicator_run',run)).error.code,'PERMISSION_DENIED')
  assert.deepEqual(sent,['workspace_patch','workspace_patch'])
})

test('new tools cannot use a locate grant or cause side effects outside their own grants', async t => {
  const dispatched = []
  const f = await setup(t, async ({ name, args }) => {
    dispatched.push(name)
    if (name === 'chart_open') return { ok: true, data: { tabRef: 'tab', market: args.market, state: 'created' } }
    return { ok: true, data: { chartRef: 'a', taskId: 'task', removed: 0 } }
  })
  const client = await f.connect()
  const call = (name, args) => client.callTool({ name, arguments: args }).then(r => r.structuredContent)
  const open = { requestId: 'one', market: { exchange: 'binance', product: 'spot', symbol: 'ETHUSDT', timeframe: '1h' } }
  const clear = { chartRef: 'a', taskId: 'task', expectedRevision: 1, requestId: 'two' }
  assert.ok(f.server.grant())
  for (const [name, args] of [
    ['chart_open', open], ['drawing_clear', clear],
    ['drawing_apply', { ...clear, drawings: [{ kind: 'line', anchors: [{timeMs: 1, price: 100}, {timeMs: 2, price: 101}] }] }],
    ['indicator_list', { chartRef: 'a' }],
    ['indicator_values', { chartRef: 'a', expectedRevision: 1, instanceId: 'one', fromMs: 0, toMs: 1 }]
  ]) assert.equal((await call(name, args)).error.code, 'PERMISSION_DENIED')
  assert.deepEqual(dispatched, [])
  assert.ok(f.server.grant('open'))
  assert.equal((await call('chart_open', open)).data.state, 'created')
  assert.equal((await call('chart_open', open)).data.tabRef, 'tab')
  assert.equal((await call('chart_open', { ...open, requestId: 'next' })).error.code, 'PERMISSION_DENIED')
  assert.equal((await call('drawing_clear', clear)).error.code, 'PERMISSION_DENIED')
  assert.ok(f.server.grant('annotate'))
  assert.equal((await call('drawing_clear', clear)).data.removed, 0)
  assert.equal((await call('drawing_clear', { ...clear, requestId: 'one' })).error.code, 'REQUEST_CONFLICT')
  assert.deepEqual(dispatched, ['chart_open','drawing_clear'])
  assert.ok(f.state().locate && f.state().annotate && !f.state().open && !f.state().indicators)
})

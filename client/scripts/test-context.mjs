import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const dir = mkdtempSync(join(tmpdir(), 'hl-evidence-'))
after(() => rmSync(dir, { recursive: true, force: true }))
await build({ entryPoints: ['src/renderer/src/application/reports.ts','src/renderer/src/application/redact.ts',
  'src/main/application/readSource.ts'], outdir: dir, entryNames: '[name]', bundle: true, platform:'node', format:'cjs' })
const require = createRequire(import.meta.url)
const { queryRows, registerReport, reports, ReportAccess } = require(join(dir, 'reports.js'))
const { readSource } = require(join(dir,'readSource.js'))
const { excerpt, redact } = require(join(dir,'redact.js'))
const hour = 3600000
function fixture() {
  const decisionIndex = Array.from({ length: 77 }, (_, i) => ({ time: (i+3)*hour, close: i === 53 ? 91 : 100,
    states: [0,48,65,76].includes(i) ? '1-' : '00' }))
  const report = { decisionIndex, decisionCount:77, checkNames:['break','exit'], warmup:3, revision:'v1',
    strategy:'test.py', markers:[], fillCount:0, tradeCount:0 }
  const pages = []
  const read = async n => {
    pages.push(n)
    return { decisions: decisionIndex.slice(n*50, n*50+50).map(d => ({time:d.time, reason:'test'})) }
  }
  const query = args => queryRows(report, hour, { table:'decisions', ...args }, read)
  return { report, pages, query }
}

test('decision comparison precedes slicing, exact checks include unevaluated, page loads coalesce', async () => {
  const { pages, query } = fixture()
  const checks = { break:true, exit:null }
  const first = await query({ checks, limit:3 })
  assert.deepEqual(pages,[0,1])
  assert.deepEqual(first.rows.map(r => r.barNumber), [4,52,69])
  assert.equal(first.rows[1].laterClose,91)
  assert.equal(first.nextCursor,3)
  assert.equal((await query({checks, cursor:3})).rows[0].outcome,'incomplete')
  assert.equal((await query({checks,outcome:'down'})).total,1)
  await assert.rejects(query({ checks:{ unknown:true } }), { code:'INVALID_ARGUMENT' })
  await assert.rejects(query({ table:'trades', checks }), { code:'INVALID_ARGUMENT' })
  await assert.rejects(query({cursor:79}), {code:'INVALID_ARGUMENT'})
})

test('gaps and older reports do not silently infer a fifth close', async () => {
  const { report, query } = fixture()
  report.decisionIndex[50].time++
  assert.equal((await query({outcome:'down'})).rows.some(r => r.index === 48),false)
  delete report.decisionIndex[3].close
  await assert.rejects(query({outcome:'flat'}), {code:'INVALID_DATA'})
  assert.equal((await query({})).rows[0].outcome,null)
})

test('authorization is per run and workspace, market round-trip invalidates locate, release rejects late page', async t => {
  const { report } = fixture()
  const chart = new EventEmitter()
  const request = { workspace:'/active', symbol:'ETHUSDT', timeframe:'1h', exchange:'binance', product:'spot', bars:[] }
  const entry = { id:'run1', request, report, chart, pinned:()=>true, stale:()=>false }
  registerReport(entry)
  t.after(() => { reports.get(entry.id)?.dispose(); delete globalThis.window })
  const session = { identify: () => ({ market:request, chartRef:'c', revision:3 }) }
  const access = new ReportAccess(session,request.workspace)
  const other = new ReportAccess(session,'/other')
  assert.equal(access.list().reports.length,0)
  access.share(['run1'])
  other.share(['run1'])
  assert.equal(other.list().reports.length,0)
  const [shared] = access.list().reports
  assert.equal(shared.pinned,true)
  assert.equal(shared.snapshotKind,'unavailable')
  const args = { ...shared, target:'signal', signalTimeMs:3*hour }
  assert.throws(() => access.locate(args),{code:'SNAPSHOT_EXPIRED'})
  chart.emit('symbolChange')
  assert.equal(access.list().reports[0].chartRef,null)
  assert.throws(() => access.locate(args),{code:'STALE_REF'})
  globalThis.window = { api: { studyPage:async () => ({decisions:[{time:3*hour}]}) } }
  const pending = access.query({reportRef:shared.reportRef,version:'v1',table:'decisions',limit:1})
  reports.get('run1').dispose()
  await assert.rejects(pending, { code:'REPORT_RELEASED' })
  assert.equal(chart.listenerCount('symbolChange'),0)
  registerReport(entry)
  assert.equal(access.list().reports.length,0)
})

test('disk versions, traversal, links and file size limits', () => {
  mkdirSync(join(dir,'indicators'))
  const path = 'indicators/demo.py'
  writeFileSync(join(dir,path),'first')
  const old = readSource(dir,path)
  writeFileSync(join(dir,path),'other')
  assert.notEqual(readSource(dir,path).version,old.version)
  if (process.platform === 'win32') {
    // File symlinks require SeCreateSymbolicLinkPrivilege. Exercise both a
    // real reparse point on the path and a multiply linked regular file.
    mkdirSync(join(dir,'other'))
    writeFileSync(join(dir,'other/demo.py'),'outside')
    symlinkSync(join(dir,'other'),join(dir,'indicators/alias'),'junction')
    assert.throws(() => readSource(dir,'indicators/alias/demo.py'))
    linkSync(join(dir,path),join(dir,'indicators/link.py'))
    assert.throws(() => readSource(dir,path))
    rmSync(join(dir,'indicators/link.py'))
  } else symlinkSync(join(dir,path),join(dir,'indicators/link.py'))
  for (const bad of ['../demo.py','indicators/../demo.py','indicators/link.py','indicators/.env','/tmp/x.py'])
    assert.throws(() => readSource(dir,bad))
  writeFileSync(join(dir,path),'x'.repeat(1048577))
  assert.throws(() => readSource(dir,path))
})

test('clip after masking private keys, credentials and absolute paths', () => {
  const raw = 'api_key="hidden"\n-----BEGIN PRIVATE KEY-----\nhidden\n-----END PRIVATE KEY-----\n' +
    'warning /Users/anna/private.py:10\n' + 'x'.repeat(20000)
  assert.doesNotMatch(redact(raw), /hidden|anna|private.py/)
  const result = excerpt(raw)
  assert.ok(result.redacted && result.truncated)
  assert.equal(result.text.length,16384)
})

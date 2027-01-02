import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { createRequire } from 'node:module'

const dir = mkdtempSync(join(tmpdir(),'hl-lab-test-'))
after(() => rmSync(dir,{recursive:true,force:true}))
await build({entryPoints:['src/main/application/copies.ts','src/main/application/jobs.ts','src/main/application/reviewed.ts'],bundle:true,platform:'node',outdir:dir})
const require = createRequire(import.meta.url)
const { Copies, hash } = require(join(dir,'copies.js'))
const path = 'indicators/test.py'
mkdirSync(join(dir,'indicators'))
const file = join(dir,path)
test('copy preview, version checks, recovery point, tamper and cleanup', t => {
  const copies = new Copies()
  t.after(() => copies.close())
  const source = 'x = bad'
  writeFileSync(file,source)
  const preview = () => copies.preview(dir,path,hash(source),'bad','good')
  const p = preview()
  assert.match(p.diff,/-bad\n\+good/)
  assert.equal(readFileSync(file,'utf8'),source)
  assert.throws(() => copies.preview(dir,'indicators/../test.py',hash(source),'bad','good'))
  assert.throws(() => copies.applied(p.changeId))
  writeFileSync(file,'user')
  assert.throws(() => copies.commit(p.changeId,p.version,false),{code:'VERSION_CONFLICT'})
  writeFileSync(file,source)
  const a = copies.commit(p.changeId,p.version,false)
  assert.equal(copies.applied(p.changeId),'x = good')
  assert.throws(() => copies.commit(p.changeId,p.version,true),{code:'VERSION_CONFLICT'})
  assert.equal(copies.commit(p.changeId,a.version,true).version,p.version)
  for (const part of ['current','restore','preview']) {
    const other = preview()
    if (part !== 'preview') copies.commit(other.changeId,other.version,false)
    writeFileSync(join(copies.base,other.changeId,part),'later edits')
    assert.throws(() => copies.commit(other.changeId,part === 'preview' ? p.version : a.version,part !== 'preview'),{code:'VERSION_CONFLICT'})
  }
  assert.equal(readFileSync(file,'utf8'),source)
  copies.close()
  assert.ok(!existsSync(copies.base))
})

test('macOS system temp alias permits a copy but a redirected workspace does not',
  { skip: process.platform !== 'darwin' }, t => {
    const root = mkdtempSync('/tmp/hl-copy-test-')
    t.after(() => rmSync(root, {recursive:true, force:true}))
    const copies = new Copies()
    t.after(() => copies.close())
    const workspace = join(root, 'workspace')
    mkdirSync(join(workspace, 'indicators'), {recursive:true})
    writeFileSync(join(workspace, path), 'bad')
    const preview = base => copies.preview(base, path, hash('bad'), 'bad', 'good')
    const p = preview(workspace)
    symlinkSync(root, join(root, 'link'))
    assert.throws(() => preview(join(root, 'link', 'workspace')), {code:'PERMISSION_DENIED'})
    assert.equal(copies.commit(p.changeId, p.version, false).phase, 'applied')
  })

const { Jobs } = require(join(dir,'jobs.js'))
const { demo } = require(join(dir,'reviewed.js'))
const python = () => resolve('../sdk/.venv', process.platform === 'win32' ? 'Scripts/python.exe':'bin/python')
const bars = Array.from({length:80},(_,i)=>{
  const close = i === 60 || i === 79 ? 110 : 100
  return {time:Date.UTC(2024,0,1,i),open:close,high:close+1,low:close-1,close,volume:5,closed:true}
})
const page = {bars, source:'loaded', market:{symbol:'BTCUSDT',timeframe:'1h',exchange:'binance',product:'spot'},
  snapshotRef:'s',chartRef:'c',revision:1,closedOnly:true,total:80,nextCursor:null,gapsBeforeMs:[],asOfMs:bars.at(-1).time+3600000}
const args = {expectedRevision:1,chartRef:'c',snapshotRef:'s',requestId:'r',period:3}
async function finish(jobs,id) {
  for (let i=0;i<500;i++) {
    const result = jobs.get(id)
    if (result.data.ended) return result
    await new Promise(resolve=>setTimeout(resolve,30))
  }
  assert.fail('no exit')
}
test('approved SDK jobs, timeout, cancellation and termination',async t=>{
  const jobs = new Jobs(python)
  t.after(()=>jobs.close())
  const indicator = {...args,changeId:'x',length:20}
  assert.throws(()=>jobs.start(indicator,page,demo+'\nprint(1)'),{code:'PERMISSION_DENIED'})
  assert.throws(()=>jobs.start(args,{...page,closedOnly:false}))
  const a = jobs.start(indicator,page,demo).data
  assert.throws(()=>jobs.start(args,page),{code:'LIMIT_EXCEEDED'})
  const r = await finish(jobs,a.runId)
  assert.equal(r.data.status,'succeeded')
  assert.equal(r.data.last,101)
  assert.equal(r.series.length,80)
  const b = jobs.start(args,page).data
  assert.equal((await finish(jobs,b.runId)).data.report.decisions,77)
  const c = jobs.start(args,page).data
  assert.equal(jobs.get(c.runId,true).data.status,'cancelling')
  assert.equal((await finish(jobs,c.runId)).data.status,'cancelled')
  const short = new Jobs(python,1)
  const d = short.start(args,page).data
  assert.equal((await finish(short,d.runId)).data.status,'timed_out')
  short.close()
  const missing = new Jobs(()=>join(dir,'absent.exe'))
  const e = missing.start(args,page).data
  assert.equal((await finish(missing,e.runId)).data.status,'failed')
  missing.close()
  const f = jobs.start(args,page).data
  jobs.close()
  assert.throws(()=>jobs.get(f.runId),{code:'STALE_REF'})
  for(let i=0;!f.ended && i<100;i++) await new Promise(resolve=>setTimeout(resolve,20))
  assert.equal(f.status,'cancelled')
})

test('unavailable temporary storage does not strand a queued job or block the next run', async t => {
  const jobs = new Jobs(python)
  t.after(()=>jobs.close())
  const key = process.platform === 'win32' ? 'TEMP' : 'TMPDIR'
  const previous = process.env[key]
  try {
    process.env[key] = join(dir,'missing-parent')
    assert.throws(()=>jobs.start(args,page),{code:'NOT_READY'})
  } finally {
    if (previous === undefined) delete process.env[key]
    else process.env[key] = previous
  }
  const run = jobs.start(args,page).data
  assert.equal((await finish(jobs,run.runId)).data.status,'succeeded')
})

// Same Electron window, workbench, editor and charts; a fresh stdio peer each round.
const assert = require('node:assert/strict')
const { ChildProcess } = require('node:child_process')
const { app } = require('electron')
const { existsSync, mkdirSync, readdirSync, readFileSync } = require('node:fs')
const { homedir } = require('node:os')
const { join, resolve } = require('node:path')
const { createConnection } = require('node:net')
const { setTimeout: sleep } = require('node:timers/promises')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')

const round = n => Math.round(n * 100) / 100
function stats(values) {
  const sorted = [...values].sort((a,b)=>a-b)
  const at = percent => round(sorted[Math.ceil(percent*sorted.length)-1])
  return { n:values.length, p50:at(.5), p95:at(.95), max:at(1) }
}
async function until(label, check) {
  for (let i=0;i<100;i++) {
    if (check()) return
    await sleep(40)
  }
  throw Error('not released: '+label)
}
async function assertGone(path) {
  await new Promise((resolve,reject)=>{
    const socket = createConnection(path)
    socket.once('connect',()=>{socket.destroy();reject(Error('endpoint still listening'))})
    socket.once('error',e=>['ENOENT','ECONNREFUSED'].includes(e.code) ? resolve() : reject(e))
  })
}

module.exports = async (win,root)=>{
  const rounds = Number(process.env.HL_STABILITY_ROUNDS ?? 20)
  assert.ok(Number.isInteger(rounds) && rounds >= 20 && rounds <= 60, 'expected 20 to 60 rounds')
  const js = expr=>win.webContents.executeJavaScript(expr)
  await js('window.prepareStability()')
  const tmp = join(root,'jobs')
  mkdirSync(tmp)
  const env = {TEMP:process.env.TEMP,TMP:process.env.TMP,TMPDIR:process.env.TMPDIR}
  for (const key of Object.keys(env)) process.env[key] = tmp
  const live = new Set()
  const started = {stdio:0,python:0,acl:0}
  const spawn = ChildProcess.prototype.spawn
  ChildProcess.prototype.spawn = function(options) {
    const result = spawn.call(this,options)
    const args = options.args ?? []
    const kind = args.includes('--profile') ? 'stdio' : args.includes('-I') && args.includes('-c') ? 'python'
      : args.includes('-NoProfile') ? 'acl' : null
    if(kind) {
      started[kind]++
      live.add(this)
      this.once('close',()=>live.delete(this))
    }
    return result
  }
  const cpu = process.cpuUsage()
  const baseline = Date.now()
  const samples = [], connections = [], timings = [], sizes = []
  const listenerCount = ()=>win.webContents.ipc.listenerCount('hl:reply')
  const ipc = listenerCount()
  const sample = () => {
    const mem = app.getAppMetrics().find(p=>p.pid===win.webContents.getOSProcessId()).memory
    return { mainMiB:round(process.memoryUsage().rss/1048576), heapMiB:round(process.memoryUsage().heapUsed/1048576),
      rendererMiB:round(mem.workingSetSize/1024) }
  }
  samples.push(sample())
  let previous, canvases
  try {
    for(let i=1;i<=rounds;i++){
      const start = performance.now()
      const index = i%2
      const profile = await js('window.stability.pair('+index+')')
      const dir = process.platform==='win32' ? join(homedir(),'AppData','Local','hl-'+profile) : '/tmp/hl-'+profile
      const file = join(dir,'ticket')
      const endpoint = process.platform==='win32'
        ? '\\\\.\\pipe\\hivelogic-'+JSON.parse(readFileSync(file,'utf8')).pipe : join(dir,'bridge')
      const client = new Client({name:'stability-probe',version:'1'})
      const transport = new StdioClientTransport({command:process.env.HL_TEST_NODE,
        args:[resolve('out/mcp/index.cjs'),'--profile',profile]})
      async function call(name,args={},error) {
        const begin = performance.now()
        const response = await client.callTool({name,arguments:args})
        timings.push(performance.now()-begin)
        sizes.push(Buffer.byteLength(JSON.stringify(response)))
        const r = response.structuredContent
        assert.equal(r.error?.code,error,name+' '+JSON.stringify(r.error))
        return r.data
      }
      try {
        await client.connect(transport)
        connections.push(performance.now()-start)
        assert.ok(!existsSync(file))
        const initial = await call('app_context')
        assert.deepEqual(initial.permissions,['read'])
        const initialChart = initial.activeChartRef
        assert.ok(initialChart)
        assert.equal((await call('market_bars',{chartRef:initialChart})).bars[0].volume,10+index)
        await js('window.stability.grant('+(1-index)+')')
        const chartRef = (await call('app_context')).activeChartRef
        assert.ok(chartRef && chartRef!==initialChart)
        if(previous){
          await call('run_get',{runId:previous.runId},'STALE_REF')
          await call('market_bars',{snapshotRef:previous.snapshotRef},'SNAPSHOT_EXPIRED')
          await call('market_bars',{chartRef:previous.chartRef},'STALE_REF')
          await call('change_revert',{requestId:'old',changeId:previous.changeId,version:previous.version},'STALE_REF')
        }
        const {bars,snapshotRef,revision:expectedRevision} = await call('market_bars',{chartRef})
        assert.equal(bars[0].volume,11-index)
        const {diskVersion:version} = await call('workspace_read')
        const copy = await call('workspace_patch',{action:'preview',requestId:'preview',version,find:'average = sma(',replace:'average =  sma('})
        const applied = await call('workspace_patch',{action:'apply',requestId:'apply',version,changeId:copy.changeId})
        await call('drawing_apply',{chartRef,expectedRevision,requestId:'draw',taskId:'same-task',drawings:[
          {kind:'line',anchors:bars.slice(59,61).map(b=>({timeMs:b.time,price:b.close}))}
        ]})
        const active = await js('window.stability.live()')
        assert.equal(active.listeners,4)
        assert.deepEqual(active.layers,index ? [1,0] : [0,1])
        const target = {chartRef,expectedRevision,snapshotRef,period:3}
        const {runId} = await call('study_run',{...target,requestId:'study'})
        const cancel = await call('run_cancel',{runId,requestId:'cancel'})
        assert.ok(['cancelling','cancelled'].includes(cancel.status))
        let done
        for(let n=0;n<100;n++){
          done = await call('run_get',{runId})
          if(done.ended) break
          await sleep(25)
        }
        assert.equal(done.status,'cancelled')
        assert.ok(done.ended)
        previous = {chartRef,snapshotRef,runId,changeId:copy.changeId,version:applied.version}
        if(index) {
          await call('study_run',{...target,requestId:'disconnect-active'})
          await js('window.stability.revoke()')
        }
      } finally { await client.close() }
      const released = await js('window.stability.closed()')
      assert.deepEqual(released.layers,[0,0])
      assert.equal(released.listeners,0)
      canvases ??= released.canvases
      assert.equal(released.canvases,canvases)
      assert.equal(listenerCount(),ipc)
      await until('child processes, profile and copy/run files',()=>!live.size && !existsSync(dir) &&
        !readdirSync(tmp).some(name=>/^hl-(copy|run)-/.test(name)))
      await assertGone(endpoint)
      samples.push(sample())
      console.log('round',i,JSON.stringify(samples.at(-1)))
    }
    assert.equal(started.stdio,rounds)
    assert.equal(started.python,rounds+Math.ceil(rounds/2))
    assert.ok(await js('window.stability.normal()'))
    const used = process.cpuUsage(cpu)
    const resources = {}
    for(const key of Object.keys(samples[0])) {
      const values = samples.map(s=>s[key])
      resources[key] = {start:values[0],first:values[1],after20:values[20],peak:Math.max(...values),last:values.at(-1)}
    }
    console.log('STABILITY OK',JSON.stringify({rounds,elapsedMs:Date.now()-baseline,
      mainCpuMs:round((used.user+used.system)/1000),started,live:live.size,ipc,canvases,
      resources,pairMs:stats(connections),callMs:stats(timings),bytes:stats(sizes)}))
  } finally {
    ChildProcess.prototype.spawn = spawn
    for(const [k,v] of Object.entries(env)) if(v===undefined) delete process.env[k]; else process.env[k]=v
  }
}

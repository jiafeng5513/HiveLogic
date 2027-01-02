import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
const [, , entry, profile] = process.argv
const client = new Client({ name: 'lab-probe', version: '1' })
await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, '--profile', profile] }))
async function call(name, args = {}, expected) {
  const result = (await client.callTool({ name, arguments: args })).structuredContent
  assert.equal(result.error?.code, expected, name + ' ' + JSON.stringify(result.error))
  return result.data
}
try {
  const disk = await call('workspace_read')
  assert.ok((await call('diagnostics_list')).entries.some(e=>e.message.includes('smx')))
  const preview = {action:'preview',version:disk.diskVersion,find:'smx(',replace:'sma(',requestId:'p'}
  const p = await call('workspace_patch',preview)
  assert.match(p.diff,/smx/)
  const apply = {action:'apply',changeId:p.changeId,version:p.version,requestId:'a'}
  const a = await call('workspace_patch',apply)
  assert.deepEqual(await call('workspace_patch',apply),a)
  await call('workspace_patch',{...apply,version:'bad'},'REQUEST_CONFLICT')
  const chart = (await call('chart_list')).charts.find(c=>c.market.symbol==='BTCUSDT' && c.ready)
  const {snapshotRef} = await call('market_bars',{chartRef:chart.chartRef})
  const target = {chartRef:chart.chartRef,expectedRevision:chart.revision,snapshotRef}
  const poll = async ({runId})=>{
    for(let i=0;i<80;i++){
      const r = await call('run_get',{runId})
      if(r.ended) return r
      await sleep(120)
    }
    assert.fail('no terminal state')
  }
  const args={...target,changeId:p.changeId,requestId:'indicator',length:20}
  const job = await call('indicator_run',args)
  assert.equal((await call('indicator_run',args)).runId,job.runId)
  const r = await poll(job)
  assert.equal(r.last,101)
  assert.ok(r.rendered && r.logs.length && r.python && r.sdk)
  const pending = await call('study_run',{...target,requestId:'cancel-me',period:3})
  await call('run_cancel',{runId:pending.runId,requestId:'cancel'})
  assert.equal((await poll(pending)).status,'cancelled')
  const study = await poll(await call('study_run',{...target,requestId:'study',period:3}))
  assert.equal(study.report.decisions,77)
  assert.equal(study.report.fills,2)
  assert.equal(study.report.equity,'999.000')
  const revert={requestId:'revert',changeId:p.changeId,version:a.version}
  assert.equal((await call('change_revert',revert)).version,p.version)
  console.log('edit')
  await sleep(500)
  await call('workspace_patch',{...preview,requestId:'late'},'VERSION_CONFLICT')
  console.log('lab verified execution, cancellation, report, revert and conflict')
} finally { await client.close() }

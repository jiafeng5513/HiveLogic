import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
const [, , entry, profile] = process.argv
const client = new Client({ name: 'context-probe', version: '1' })
await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, '--profile', profile] }))
async function call(name, args = {}, expected) {
  const result = (await client.callTool({ name, arguments: args })).structuredContent
  assert.equal(result.error?.code, expected, name + ' ' + JSON.stringify(result.error))
  return result.data
}
try {
  const { reports, researchAvailable } = await call('study_list')
  assert.equal(researchAvailable, false)
  assert.equal(reports.length, 2)
  const full = reports.find(r => r.decisionCount === 77)
  const short = reports.find(r => r.decisionCount === 17)
  assert.ok(full.pinned && full.snapshotRef && short.chartRef !== full.chartRef)
  const original = await call('market_bars', { snapshotRef:full.snapshotRef })
  assert.equal(original.source, 'report')
  assert.equal(original.total, 80)
  assert.equal(original.bars[60].close, 110)
  const key = ({reportRef, version}) => ({reportRef, version})
  const query = (r, opts) => call('study_query', { ...key(r), table:'decisions', ...opts })
  const checks = { 价格突破:true }
  const first = await query(full, {limit:50})
  assert.equal(first.nextCursor, 50)
  const second = await query(full, {cursor:50,limit:50})
  assert.equal(second.rows.length, 27)
  assert.equal(second.rows[0].barNumber, 54)
  await call('study_query', {...key(full), table:'decisions', version:'old'}, 'VERSION_CONFLICT')
  const detail = await query(short, {checks})
  assert.deepEqual(detail.rows.map(r => r.record.status), ['filled','already_long','no_next_open'])
  const fills = await query(short, {table:'fills'})
  assert.equal(fills.total, 2)
  assert.equal(fills.rows[0].record.signalTime, detail.rows[0].timeMs)
  assert.equal((await query(short, {table:'trades'})).total, 1)
  let seq = 0
  async function locate(r, row, target, error) {
    const args = { ...key(r), chartRef:r.chartRef, expectedRevision:r.chartRevision,
      signalTimeMs: row.timeMs, target, requestId: 'move-' + ++seq }
    const result = await call('study_locate', args, error)
    if (!error) {
      assert.equal(result.matchedTimeMs, target === 'fill' ? row.record.fillTime : row.timeMs)
      assert.equal(result.snapshotRef,r.snapshotRef)
      await sleep(180)
    }
  }
  await locate(short,detail.rows[1],'fill','NO_FILL')
  await locate(short,detail.rows[2],'fill','NO_FILL')
  await locate(short,detail.rows[0],'signal')
  await locate(short,detail.rows[0],'fill')
  console.log('switch')
  await sleep(400)
  const cases = (await query(full, {checks})).rows
  assert.deepEqual(cases.map(row => row.barNumber), [4,50,61,80])
  assert.deepEqual(cases.map(row => row.outcome), ['up','flat','down','incomplete'])
  for (const row of cases) {
    const match = await query(full, {checks,outcome:row.outcome})
    assert.equal(match.total,1)
    await locate(full,match.rows[0],'signal')
  }
  const disk = await call('workspace_read')
  assert.ok(disk.text.includes('Int(20,'))
  await call('workspace_read',{path:'../outside.py'},'PERMISSION_DENIED')
  const draft = await call('editor_context')
  assert.equal(draft.text, '# unsaved-probe\n')
  assert.ok(draft.modified && draft.differsFromDisk && draft.selection)
  const diag = await call('diagnostics_list',{contextRef:draft.contextRef})
  assert.ok(diag.truncated && diag.entries.some(e => e.message.includes('missing_')))
  assert.doesNotMatch(JSON.stringify(diag),/should-not-leak|\/Users\/|\/private\//)
  console.log('external')
  await sleep(500)
  await call('workspace_read',{},'VERSION_CONFLICT')
  console.log('reports, selection, diagnostics and external edit verified')
} finally { await client.close() }

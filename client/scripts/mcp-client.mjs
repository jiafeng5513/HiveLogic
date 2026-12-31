import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
const [, , entry, profile] = process.argv
const client = new Client({ name: 'desktop-probe', version: '1' })
await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, '--profile', profile] }))
async function call(name, args = {}) {
  const start = Date.now()
  const result = await client.callTool({ name, arguments: args })
  const r = result.structuredContent
  console.log(name, r.ok ? 'OK' : r.error.code, Date.now() - start, 'ms', Buffer.byteLength(JSON.stringify(result)), 'B')
  return r
}
try {
  assert.equal((await client.listTools()).tools.length, 15)
  const { activeChartRef: chartRef, permissions } = (await call('app_context')).data
  assert.deepEqual(permissions, ['read'])
  assert.equal((await call('chart_list')).data.charts.find(c => c.active).chartRef, chartRef)
  const snap = (await call('market_bars', { chartRef })).data
  const { bars, snapshotRef, revision: expectedRevision } = snap
  assert.equal(bars.length, 80)
  const cut = (await call('market_bars', { chartRef, toMs: bars[61].time })).data
  assert.equal(cut.total, 61)
  assert.equal(cut.bars[65], undefined)
  const target = bars.findLast((b, i) => i >= 3 && b.close > Math.max(...bars.slice(i-3,i).map(x => x.high)) &&
    bars[i+5]?.close < b.close)
  assert.equal(target.time, bars[60].time)
  const args = { chartRef, snapshotRef, expectedRevision, timeMs: target.time, requestId: 'one' }
  assert.equal((await call('chart_locate', args)).error.code, 'PERMISSION_DENIED')
  console.log('grant')
  for (let i = 0; i < 10; i++) {
    await sleep(100)
    if ((await call('app_context')).data.permissions.includes('locate')) break
  }
  assert.equal((await call('chart_locate', { ...args, requestId: 'absent', timeMs: target.time+1 })).error.code, 'BAR_NOT_LOADED')
  assert.equal((await call('chart_locate', args)).data.close, 110)
  assert.equal((await call('chart_locate', { ...args, requestId: 'two' })).error.code, 'PERMISSION_DENIED')
} finally { await client.close() }

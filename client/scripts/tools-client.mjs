import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
const [, , entry, profile] = process.argv
const client = new Client({ name: 'tools-probe', version: '1' })
await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, '--profile', profile] }))
async function call(name, args = {}, error) {
  const reply = (await client.callTool({ name, arguments: args })).structuredContent
  assert.equal(reply.error?.code, error, name + ' ' + JSON.stringify(reply.error))
  return reply.data
}
try {
  const market = { exchange: 'binance', product: 'spot', symbol: 'ETHUSDT', timeframe: '1h' }
  const open = { market, requestId: 'create' }
  const { tabRef } = await call('chart_open', open)
  assert.equal((await call('chart_open', open)).tabRef, tabRef)
  await call('chart_open', { ...open, requestId: 'extra' }, 'PERMISSION_DENIED')
  let chart, status
  for (let i = 0; i < 30; i++) {
    await sleep(250)
    chart = (await call('chart_list')).charts.find(c => c.tabRef === tabRef)
    if (!chart?.ready) continue
    status = await call('indicator_list', { chartRef: chart.chartRef })
    if (status.calculation === 'ready') break
  }
  assert.deepEqual(chart.market, market)
  console.log('calculation', status?.calculation)
  assert.equal(status.calculation, 'ready')
  const { chartRef, revision: expectedRevision } = chart
  const { bars } = await call('market_bars', { chartRef })
  const sma = status.indicators.find(i => i.id === 'demo_sma')
  assert.equal(sma.params.length, 20)
  assert.ok(sma.computedAtMs && sma.sourceVersion)
  const { rows } = await call('indicator_values', { chartRef, expectedRevision, instanceId: sma.instanceId,
    fromMs: bars[0].time, toMs: bars.at(-1).time + 1 })
  assert.equal(rows[18].state, 'warmup')
  assert.equal(rows.at(-1).values.sma, 169.5)
  const base = { chartRef, expectedRevision, taskId: 'a' }
  const anchors = bars.slice(-2).map(b => ({ timeMs: b.time, price: b.close }))
  const drawings = [{ kind: 'line', anchors }, { kind: 'rectangle',
    anchors: [{ timeMs: anchors[0].timeMs, price: 176 }, { timeMs: anchors[1].timeMs, price: 180 }] }]
  const result = await call('drawing_apply', { ...base, requestId: 'mark', drawings })
  assert.deepEqual(result.drawings.map(({kind,anchors}) => ({kind,anchors})), drawings)
  await sleep(350)
  assert.equal((await call('drawing_clear', { ...base, taskId: 'b', requestId: 'other' })).removed, 0)
  assert.equal((await call('drawing_clear', { ...base, requestId: 'clear' })).removed, 2)
  assert.equal((await call('drawing_clear', { ...base, requestId: 'repeat' })).removed, 0)
  console.log('fail-demo')
  for (let i = 0; i < 25; i++) {
    await sleep(250)
    status = await call('indicator_list', { chartRef })
    if (status.calculation === 'failed') break
  }
  assert.equal(status.calculation, 'failed')
  const retained = await call('indicator_values', { chartRef, expectedRevision, instanceId: sma.instanceId,
    fromMs: bars.at(-1).time, toMs: bars.at(-1).time + 1 })
  assert.equal(retained.indicator.status, 'failed')
  assert.equal(retained.indicator.retained, true)
  assert.equal(retained.indicator.computedAtMs, sma.computedAtMs)
  assert.equal(retained.rows[0].values.sma, 169.5)
  assert.ok(!JSON.stringify(retained).includes('controlled probe'))
  console.log('Failed refresh retained SMA with original provenance')
} finally { await client.close() }

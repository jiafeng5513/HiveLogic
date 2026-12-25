// Run from client with the SDK dev environment installed. No market connection needed.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { build } from 'vite'

const python = process.env.HIVELOGIC_PYTHON || resolve('../sdk/.venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const frames = JSON.parse(execFileSync(python, ['-c', `
import json
from pathlib import Path
from fastapi.testclient import TestClient
from hivelogic.server import app

client = TestClient(app)
script = str(Path('../workspace/indicators/breakout.py').resolve())
info = client.post('/v1/meta', json={'scriptPath':script,'inputs':{'period':20}}).json()
assert info['lookback']==21 and info['diagnostics'] is None, info
hour = 3600000
start = 1740787200000
rows = [dict(time=start+i*hour,open=c,high=c+1,low=c-1,close=c,volume=10)
        for i,c in enumerate([100,99,100,103,106,105])]
frames = []
def capture(n, offset=0):
    bars = rows[:n]
    market = dict(exchange='okx',product='spot',symbol='BTC-USDT',timeframe='1h',
                  timezone='Asia/Shanghai', asOfMs=start+n*hour+offset)
    result = client.post('/v1/calculate', json=dict(requestId='check',scriptPath=script,
                         bars=bars,context=market,forceReload=False)).json()
    assert result['diagnostics'] is None, result
    frames.append(dict(bars=[dict(row) for row in bars], **result))

capture(5,-1)
capture(5)
rows[4].update(low=101,close=102)
capture(5)
rows[4].update(low=105,close=106)
capture(6,-1)
print(json.dumps(frames))
`], { cwd: resolve('../sdk'), encoding: 'utf8' }))

const bundle = await build({
  configFile: false, publicDir: false, logLevel: 'error',
  build: { write: false, minify: false, lib: {
    entry: resolve('src/renderer/src/python/bridgeIndicator.ts'), formats: ['es']
  }}
})
const entry = [bundle].flat()[0].output.find(chunk => chunk.isEntry)
const { bridgeFromCache } = await import('data:text/javascript;base64,' + Buffer.from(entry.code).toString('base64'))
for (const [i, frame] of frames.entries()) {
  const plugin = bridgeFromCache({
    ...frame, scriptId: frame.meta.id, symbol: 'BTC-USDT', timeframe: '1h',
    barTimes: frame.bars.map(row => row.time)
  })
  const plot = plugin.descriptor.plots[0]
  assert.equal(plot.shape, 'labelUp')
  assert.equal(plot.position, 'belowBar')
  assert.equal(plugin.descriptor.defaultConfig.period, 3)
  const expected = [null, null, null, 102, i === 0 || i === 2 ? null : 105]
  if (i === 3) expected.push(null)
  for (const from of [0, 2]) {
    const result = plugin.calculate(frame.bars.slice(from), {})
    assert.deepEqual(result.series.map(row => row?.signal ?? null), expected.slice(from))
  }
}
console.log('Breakout: 4 API frames × 2 chart windows passed')

// Static labels should remain readable. Preserve distinct and per-point colours.
for (const [textColor, dynamic, expected] of [
  ['#EF5350', false, undefined], ['#ffffff', false, '#ffffff'], ['#ef5350', true, '#ef5350']
]) {
  const frame = frames[0]
  const plot = { ...frame.meta.plots[0], textColor, color: 0, ...(dynamic ? { paletteBy: 'tone' } : {}) }
  const plugin = bridgeFromCache({
    ...frame, scriptId: frame.meta.id, symbol: 'BTC-USDT', timeframe: '1h',
    meta: { ...frame.meta, plots: [plot], style: { colors: ['#ef5350'] } },
    barTimes: frame.bars.map(row => row.time)
  })
  assert.equal(plugin.descriptor.plots[0].textColor, expected)
}
console.log('Label contrast: static, custom and dynamic colours passed')

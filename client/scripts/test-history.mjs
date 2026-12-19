// Run from client after installing the editable SDK. No live exchange needed.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { createRequire } from 'node:module'

const dir = mkdtempSync(join(tmpdir(), 'hive-history-'))
const path = join(dir, 'history.sqlite')
const step = 3600000
const request = {
  exchange: 'okx', product: 'spot', symbol: 'BTC-USDT', timeframe: '1h',
  period: 3, asOfMs: 1003 * step, history: { start: 3 * step, end: 1003 * step }, bars: []
}
const run = snapshot => JSON.parse(execFileSync(process.env.PYTHON || '../sdk/.venv/bin/python',
  ['-I', '-B', '-m', 'hivelogic.study', resolve('../workspace')], {
    input: JSON.stringify({ ...request, snapshot }), encoding: 'utf8', timeout: 30000, stdio: 'pipe'
  }))
try {
  const outfile = join(dir, 'history.cjs')
  await build({ entryPoints: ['src/main/history.ts'], bundle: true, platform: 'node', outfile })
  const { prepareHistory } = createRequire(import.meta.url)(outfile)
  let calls = 0
  function page(symbol, tf, n, end) {
    calls++
    return Array.from({ length: n }, (_, i) => ({
      time: end - (i + 1) * step, open: 100, high: 101, low: 99, close: 100, volume: 20
    }))
  }
  await assert.rejects(prepareHistory(path, request, (...args) => {
    if (calls) throw Error('offline')
    return page(...args)
  }), /offline/)
  const saved = await prepareHistory(path, request, page)
  assert.equal(calls, 11)
  const offline = () => { throw Error('unexpected fetch') }
  assert.deepEqual(await prepareHistory(path, request, offline), saved)
  const report = run(saved)
  assert.equal(report.snapshotId, saved.id)
  assert.equal(report.performance.curve.length, 1000)
  assert.equal(report.performance.curve[0].time, 4 * step)
  const db = new DatabaseSync(path)
  db.exec('DELETE FROM candles WHERE time=0')
  await assert.rejects(prepareHistory(path, request, () => []), /预热不足/)
  const revised = await prepareHistory(path, request, (...args) => {
    assert.deepEqual(args.slice(2), [1, step])
    return [{ ...page(...args)[0], volume: 25 }]
  })
  assert.notEqual(revised.id, saved.id)
  assert.deepEqual(run(saved), report)
  db.exec("UPDATE snapshots SET payload='{}'")
  db.close()
  assert.throws(() => run(saved), /校验失败/)
  await assert.rejects(prepareHistory(path, { ...request, asOfMs: request.asOfMs - 1 }, offline), /已收盘/)
  await assert.rejects(prepareHistory(path, { ...request, product: 'usdm' }, offline), /现货/)
  console.log('History and SDK replay passed')
} finally {
  rmSync(dir, { recursive: true, force: true })
}

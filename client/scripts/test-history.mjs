// Run from client after installing the editable SDK. No live exchange needed.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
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
  strategy: 'volume_breakout.py', inputs: { 'breakout.window': 3 }, warmup: 3, asOfMs: 1003 * step, history: { start: 3 * step, end: 1003 * step }, bars: []
}
const python = process.env.PYTHON || process.env.HIVELOGIC_PYTHON || resolve('../sdk/.venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const run = snapshot => JSON.parse(execFileSync(python,
  ['-I', '-X', 'utf8', '-B', '-m', 'hivelogic.study', resolve('../workspace')], {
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
  // Exercise the desktop process bridge with the editable SDK, without Electron.
  const bridge = join(dir, 'study.cjs')
  await build({
    entryPoints: ['src/main/study.ts'], bundle: true, platform: 'node', outfile: bridge,
    plugins: [{
      name: 'test-interpreter',
      setup(build) {
        build.onResolve({ filter: /^\.\/pythonRuntime$/ }, () => ({ path: 'env', namespace: 'test' }))
        build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
          contents: 'export const getStatus = () => ({ env: { gateOpen: true, selectedPython: ' +
            JSON.stringify(python) + ' } })'
        }))
      }
    }]
  })
  const { StudyJobs } = createRequire(import.meta.url)(bridge)
  const workspace = resolve('../workspace')
  const events = []
  const jobs = new StudyJobs(event => events.push(event))
  const schema = await jobs.describe('sample', workspace, request.strategy)
  assert.equal(schema.warmup, 'breakout.window')
  assert.equal(schema.fields['breakout.ratio'].default, 1.5)
  assert.equal(schema.revision, report.revision)
  const summary = await jobs.run('sample', { ...request, workspace }, async () => saved)
  const { trades, ...stats } = report.performance
  assert.deepEqual(summary.performance, stats)
  assert.deepEqual(summary.lines, report.lines)
  assert.deepEqual(summary.lines[0].values, Array(1000).fill(101))
  // Render the same signal against two different loaded windows using TradeCanvas geometry.
  const overlay = join(dir, 'lines.cjs')
  await build({ entryPoints: ['src/renderer/src/components/studyLines.ts'], bundle: true, platform: 'node', outfile: overlay })
  const { studyLines } = createRequire(import.meta.url)(overlay)
  const { plugin } = studyLines(summary, 'sample', summary.decisionIndex[15].time)
  const dots = []
  const canvas = {
    save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, fillRect() {},
    moveTo() {}, lineTo() {}, stroke() {}, arc(x, y) { dots.push([x, y]) }, fill() {}
  }
  for (const start of [10, 12]) {
    const data = summary.decisionIndex.slice(start, start + 10).map(({ time }) => ({ time: time / 1000 }))
    plugin.render(canvas, { data, viewport: {
      offset: 0, chartRect: { x: 0, y: 0, width: 200, height: 100 },
      visibleRange: { from: 0, to: 9 }, priceRange: { min: 91, max: 111 }, barWidth: 10, barSpacing: 2
    } })
  }
  assert.deepEqual(dots, [[65, 50], [41, 50]])
  assert.equal(summary.fillCount, report.fills.length)
  assert.equal(summary.tradeCount, trades.length)
  assert.equal(events[0].done, 0)
  assert.equal(events.at(-1).done, 1000)
  assert.ok(events.every(e => e.id === 'sample' && e.total === 1000))
  assert.equal(summary.decisionCount, 1000)
  assert.equal(summary.decisions, undefined)
  const decisions = []
  for (let i = 0; i < 20; i++) decisions.push(...(await jobs.page('sample', 'decisions', i)).decisions)
  assert.deepEqual(decisions, report.decisions)
  assert.deepEqual(summary.decisionIndex.map(row => row.time), decisions.map(d => d.time))
  assert.equal(summary.decisionIndex[0].states, '0')
  assert.equal(summary.runtime.strategyPath, join(workspace, 'strategies', request.strategy))
  await assert.rejects(jobs.page('sample', 'decisions', 20), /页码/)
  jobs.release('sample')

  // Force enough trades for multiple pages and an incomplete last page.
  mkdirSync(join(dir, 'strategies'))
  const script = join(dir, 'strategies', 'alternate.py')
  writeFileSync(script, 'from hivelogic import StrategyContext, strategy\n@strategy("Plain")\ndef on_bar(ctx: StrategyContext):\n    return (ctx.trade.exit_long if ctx.position.active else ctx.trade.enter_long)(reason="test")\n')
  const body = { ...request, sizing: { percent: 0.5 }, workspace: dir, strategy: 'alternate.py', inputs: {}, warmup: 0,
    history: { start: 3 * step, end: 206 * step } }
  const short = await prepareHistory(path, body, offline)
  const result = await jobs.run('many', body, async () => short)
  assert.deepEqual(result.defaultSize, { source: 'default', kind: 'percent', value: '0.5' })
  const entry = (await jobs.page('many', 'fills', 0)).fills[0]
  const firstTrade = (await jobs.page('many', 'trades', 0)).trades[0]
  const firstDecision = (await jobs.page('many', 'decisions', 0)).decisions[0]
  assert.equal(firstTrade.entryIntentId, firstDecision.intentId)
  assert.equal(entry.intentId, firstDecision.intentId)
  assert.equal(entry.signalTime, firstDecision.time)
  assert.equal(result.markers[0].signalTime, firstDecision.time)
  assert.equal(entry.time, firstDecision.available)
  assert.deepEqual(entry.sizing, result.defaultSize)
  assert.equal(Number(entry.cash), 500.5)
  assert.equal(result.fillCount, 202)
  assert.equal(result.tradeCount, 101)
  assert.equal(result.markers.length, 202)
  assert.equal(result.fills, undefined)
  for (const kind of ['trades', 'fills']) {
    const n = kind === 'trades' ? 101 : 202
    const rows = []
    for (let i = 0; i < Math.ceil(n / 50); i++) rows.push(...(await jobs.page('many', kind, i))[kind])
    assert.equal(rows.length, n)
    rows.forEach((row, i) => assert.equal(row.time ?? row.entryTime, (4 + (kind === 'trades' ? 2 : 1) * i) * step))
    await assert.rejects(jobs.page('many', kind, -1), /页码/)
    await assert.rejects(jobs.page('many', kind, Math.ceil(n / 50)), /页码/)
  }
  // A missing dependency or missing data must never publish a ready report.
  const previous = structuredClone(result)
  const oldPage = await jobs.page('many', 'decisions', 0)
  const missing = { ...body, history: undefined, asOfMs: 2 * step, bars: [page('BTC-USDT', '1h', 1, step)[0]] }
  writeFileSync(script, 'from library.missing_s12 import signal\nfrom hivelogic import StrategyContext, strategy\n@strategy("Plain")\ndef on_bar(ctx: StrategyContext): return signal()\n')
  await assert.rejects(jobs.run('retry', missing, async () => undefined), /ModuleNotFoundError.*library/)
  await assert.rejects(jobs.page('retry', 'decisions', 0), /已释放/)
  writeFileSync(script, 'from hivelogic import StrategyContext, strategy\n@strategy("Plain")\ndef on_bar(ctx: StrategyContext): return None\n')
  await assert.rejects(jobs.run('retry', body, async () => undefined), /缺少本地行情快照/)
  await assert.rejects(jobs.run('retry', { ...missing, bars: [] }, async () => undefined), /已收盘样本/)
  await assert.rejects(jobs.page('retry', 'decisions', 0), /已释放/)
  const recovered = await jobs.run('retry', body, async () => short)
  assert.notEqual(recovered.revision, previous.revision)
  assert.equal(recovered.fillCount, 0)
  assert.deepEqual(result, previous)
  assert.deepEqual(await jobs.page('many', 'decisions', 0), oldPage)
  jobs.release('retry')
  jobs.release('many')
  await assert.rejects(jobs.page('many', 'fills', 0), /已释放/)
  writeFileSync(script, 'import time\nfrom hivelogic import StrategyContext, strategy\n@strategy("Plain")\ndef on_bar(ctx: StrategyContext): time.sleep(10)\n')
  const slow = new StudyJobs(e => { if (e.id === 'cancel') slow.release(e.id) }, 2000)
  await assert.rejects(slow.run('cancel', body, async () => short), /已取消/)
  await assert.rejects(slow.run('timeout', body, async () => short), /超时/)
  const controller = new AbortController()
  await assert.rejects(prepareHistory(path, { ...request, symbol: 'ETH-USDT' }, async () => {
    controller.abort(Error('cancel history'))
    return []
  }, controller.signal), /cancel history/)
  assert.deepEqual(await prepareHistory(path, request, offline), saved)
  assert.equal(report.snapshotId, saved.id)
  assert.equal(report.performance.curve.length, 1000)
  assert.equal(report.performance.curve[0].time, 4 * step)
  const db = new DatabaseSync(path)
  db.exec('DELETE FROM candles WHERE time=0')
  await assert.rejects(prepareHistory(path, request, () => []), /预热不足/)
  const revised = await prepareHistory(path, request, (...args) => {
    assert.deepEqual(args.slice(2, 4), [1, step])
    return [{ ...page(...args)[0], volume: 25 }]
  })
  assert.notEqual(revised.id, saved.id)
  assert.deepEqual(run(saved), report)
  db.exec("UPDATE snapshots SET payload='{}'")
  db.close()
  assert.throws(() => run(saved), /校验失败/)
  await assert.rejects(jobs.run('corrupt', { ...request, workspace }, async () => saved), /校验失败/)
  await assert.rejects(prepareHistory(path, { ...request, asOfMs: request.asOfMs - 1 }, offline), /已收盘/)
  await assert.rejects(prepareHistory(path, { ...request, product: 'usdm' }, offline), /现货/)
  console.log('History and SDK replay passed')
} finally {
  rmSync(dir, { recursive: true, force: true })
}

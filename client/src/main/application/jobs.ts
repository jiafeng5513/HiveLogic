import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ApplicationError, tools, type Input, type Output } from '../../shared/application/contract'
import { hash } from './copies'
import { demo, breakout } from './reviewed'

// Only these two bundled, reviewed sources reach Python. The caller supplies
// validated data and a numeric parameter, never a command or a script path.
const worker = `
import json, sys
from pathlib import Path
from hivelogic import __version__
from hivelogic.runtime import run_calculate
from hivelogic.study import study
req=json.load(sys.stdin)
period=req.pop("parameter")
kind=req.pop("kind")
def send(**obj):
    print(json.dumps(obj, allow_nan=False),flush=True)
send(python=sys.version.split()[0],sdk=__version__)
if kind=="indicator":
    bars=req.pop("bars")
    r=run_calculate(request_id="lab",script_path=str(Path("indicators/demo.py").resolve()),
        context=req,bars=bars,inputs={"length":period})
    if r.diagnostics:
        raise ValueError("calculation")
    send(series=r.series["sma"])
else:
    req.update(strategy="breakout.py",inputs={"period":period})
    r=study(Path.cwd(),req,progress=lambda n,total: send(progress=n))
    fills=r["fills"]
    send(report=dict(decisions=len(r["decisions"]),fills=len(fills),equity=r["equity"],
        firstSignalMs=fills[0]["signalTime"] if fills else None,
        firstFillMs=fills[0]["time"] if fills else None))
`
type Run = Output<'run_get'>
type Entry = { run: Run; series?: (number|null)[]; child?: ChildProcess; stop?: 'cancelled'|'timed_out'|'failed' }
type Args = Input<'study_run'> | Input<'indicator_run'>
export class Jobs {
  private entries = new Map<string, Entry>()
  private closed = false
  constructor(private python: () => string | null, private timeout = 15000) {}

  get(id: string, cancel = false) {
    const entry = this.entries.get(id)
    if (!entry) throw new ApplicationError('STALE_REF','运行已释放')
    if (cancel) this.stop(entry, 'cancelled')
    return { data: entry.run, series: entry.series }
  }

  private stop(entry: Entry, reason: Entry['stop']) {
    if (entry.run.ended || entry.stop) return
    entry.stop = reason
    entry.run.status = 'cancelling'
    entry.child?.kill()
  }

  start(args: Args, page: Output<'market_bars'>, source?: string) {
    if (this.closed || this.entries.size >= 16 || [...this.entries.values()].some(e => !e.run.ended))
      throw new ApplicationError('LIMIT_EXCEEDED','每次配对仅允许一个活动运行，累计最多 16 次')
    const indicator = 'changeId' in args
    if (indicator && source?.replaceAll('\r\n','\n') !== demo)
      throw new ApplicationError('PERMISSION_DENIED','仅可运行预审的 Demo SMA 原文，其他代码只能预览和编辑副本')
    const python = this.python()
    if (!python) throw new ApplicationError('NOT_READY','请先配置 Python SDK')
    const { chartRef, expectedRevision, snapshotRef, requestId } = args
    const parameter = indicator ? args.length : args.period
    const total = page.bars.length
    if (page.source !== 'loaded' || !page.closedOnly || page.bars.some(b => !b.closed) ||
        page.nextCursor !== null || total !== page.total || page.gapsBeforeMs.length ||
        total < parameter + (indicator ? 0 : 1) || page.chartRef !== chartRef ||
        page.snapshotRef !== snapshotRef || page.revision !== expectedRevision)
      throw new ApplicationError('INVALID_ARGUMENT','请选择完整且连续的已收盘快照，最多 300 根并满足预热')
    const runId = randomUUID()
    const script = indicator ? demo : breakout
    const run: Run = { runId, kind: indicator ? 'indicator' : 'study', requestId, chartRef, snapshotRef,
      expectedRevision, parameter, status: 'queued', started: Date.now(), total, progress: 0,
      scriptVersion: hash(script), dataVersion: hash(JSON.stringify(page.bars)),
      changeId: indicator ? args.changeId : undefined, logs: ['queued'] }
    const entry: Entry = { run }
    // Publish the job only after creating its private directory and starting
    // the child. A setup failure must not consume a slot or strand the queue.
    let dir: string | undefined
    const clean = () => {
      if (dir) rmSync(dir,{force:true,recursive:true,maxRetries:3})
    }
    let child
    try {
      dir = mkdtempSync(join(tmpdir(),'hl-run-'))
      const folder = join(dir, indicator ? 'indicators' : 'strategies')
      mkdirSync(folder)
      writeFileSync(join(folder, indicator ? 'demo.py' : 'breakout.py'),script,{ flag:'wx',mode:0o600 })
      child = spawn(python,['-I','-B','-X','utf8','-c',worker],{
        cwd:dir, windowsHide:true, stdio:'pipe',
        env:{ SystemRoot:process.env.SystemRoot, TEMP:dir, TMP:dir, TMPDIR:dir, PATH:process.env.PATH }
      })
    } catch {
      try { clean() } catch { console.warn('Temporary MCP run cleanup failed') }
      throw new ApplicationError('NOT_READY','无法创建运行目录或启动进程，请检查临时目录和解释器')
    }
    this.entries.set(runId,entry)
    entry.child = child
    const timer = setTimeout(() => this.stop(entry,'timed_out'), this.timeout)
    let buffer = '', bytes = 0
    let series: (number|null)[] | undefined
    let report: Run['report']
    child.on('spawn', () => {
      if (!entry.stop) { run.status = 'running'; run.logs.push('running') }
    })
    child.on('error', () => this.stop(entry,'failed'))
    child.stderr.resume() // Never forward arbitrary traceback, paths or environment.
    child.stdin.on('error', () => this.stop(entry,'failed'))
    child.stdout.setEncoding('utf8')
    child.stdout.on('data',(chunk: string) => {
      bytes += Buffer.byteLength(chunk)
      if (bytes > 65536) return this.stop(entry,'failed')
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop()!
      for (const line of lines) {
        try {
          const msg = JSON.parse(line)
          if (msg.python) { run.python = msg.python; run.sdk = msg.sdk }
          if (Number.isInteger(msg.progress)) run.progress = msg.progress
          if (msg.series) series = msg.series
          if (msg.report) report = msg.report
        } catch { this.stop(entry,'failed') }
      }
    })
    child.on('close', code => {
      clearTimeout(timer)
      entry.child = undefined
      try { clean() } catch { entry.stop = 'failed' }
      if (!entry.stop && code === 0 && (indicator
        ? series?.length === total && series.every(v => v === null || Number.isFinite(v)) && Number.isFinite(series.at(-1))
        : tools.run_get.output.shape.report.unwrap().safeParse(report).success)) {
        run.status = 'succeeded'
        run.progress = total
        if (indicator) {
          entry.series = series
          run.last = series!.at(-1)!
          run.timeMs = page.bars.at(-1)!.time
        } else run.report = report
      } else run.status = entry.stop ?? 'failed'
      run.ended = Date.now()
      run.logs.push(run.status + ' · ' + run.progress + '/' + run.total)
    })
    child.stdin.end(JSON.stringify({ ...page.market, asOfMs: page.asOfMs, kind:run.kind, parameter,
      bars:page.bars.map(({closed:_,...bar})=>bar) }))
    return { data:run }
  }

  close() {
    this.closed = true
    for (const entry of this.entries.values()) this.stop(entry,'cancelled')
    this.entries.clear()
  }
}

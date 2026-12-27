import { spawn } from 'child_process'
import { mkdtemp, readFile, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { STUDY_PAGE_SIZE, type StudyReport, type StudyRequest, type StrategyDescription,
  type StudyProgress, type StudyTable, type StudyPage } from '../shared/ipc'
import { getStatus } from './pythonRuntime'
import { pythonProcessEnv } from './pythonProcessEnv'

type Progress = (done: number, total: number) => void
type Job = { controller: AbortController; directory?: string; ready?: StudyReport }
type Snapshot = { id: string; path: string }

async function cleanup(job: Job) {
  if (job.directory) await rm(job.directory, { recursive: true, force: true, maxRetries: 2 })
    .catch(error => console.warn('回测临时文件清理失败', error))
}

// One owner per renderer. The renderer never supplies a filesystem path for results.
export class StudyJobs {
  private jobs = new Map<string, Job>()
  constructor(private notify: (event: StudyProgress) => void, private timeoutMs = 30_000) {}

  release(id: string) {
    const job = this.jobs.get(id)
    if (!job) return
    this.jobs.delete(id)
    job.controller.abort(new Error('已取消'))
    if (job.ready) void cleanup(job)
  }

  dispose() {
    for (const id of this.jobs.keys()) this.release(id)
  }

  private async task<T>(id: string, execute: (job: Job) => Promise<T>): Promise<T> {
    if (!id || this.jobs.has(id)) throw new Error('回测任务标识无效或重复')
    const job: Job = { controller: new AbortController() }
    this.jobs.set(id, job)
    const timer = setTimeout(() => job.controller.abort(new Error('回测超时')), this.timeoutMs)
    try {
      const result = await execute(job)
      job.controller.signal.throwIfAborted()
      return result
    } catch (error) {
      job.ready = undefined
      throw job.controller.signal.reason ?? error
    } finally {
      clearTimeout(timer)
      if (!job.ready) {
        if (this.jobs.get(id) === job) this.jobs.delete(id)
        await cleanup(job)
      }
    }
  }

  describe(id: string, workspace: string, strategy: string) {
    return this.task<StrategyDescription>(id, job =>
      invokeStudy(workspace, { strategy, describe: true }, job.controller.signal))
  }

  run(id: string, request: StudyRequest, prepare: (signal: AbortSignal, progress: Progress) => Promise<Snapshot | undefined>) {
    return this.task<StudyReport>(id, async job => {
      const { signal } = job.controller
      if (!Array.isArray(request.bars) || request.bars.length > 300) throw new Error('最多 300 根')
      const progress = (phase: StudyProgress['phase']): Progress => (done, total) => {
        if (!signal.aborted) this.notify({ id, phase, done, total })
      }
      const snapshot = await prepare(signal, progress('history'))
      signal.throwIfAborted()
      job.directory = await mkdtemp(join(tmpdir(), 'hive-study-'))
      const report = await invokeStudy<StudyReport>(request.workspace, { ...request, snapshot },
        signal, job.directory, progress('running'))
      if (!report.runtime || report.decisionIndex?.length !== report.decisionCount ||
          !report.defaultSize || !Array.isArray(report.markers) || !report.performance?.curve?.length ||
          report.decisionCount !== report.performance.curve.length)
        throw new Error('请更新 Python SDK 后再运行回测')
      job.ready = report
      return report
    })
  }

  async page(id: string, table: StudyTable, index: number): Promise<StudyPage> {
    const job = this.jobs.get(id)
    if (!job?.ready || !job.directory) throw new Error('回测结果已释放')
    if (table !== 'trades' && table !== 'fills' && table !== 'decisions') throw new Error('未知明细类型')
    const total = { fills: job.ready.fillCount, trades: job.ready.tradeCount, decisions: job.ready.decisionCount }[table]
    if (!Number.isSafeInteger(index) || index < 0 || index * STUDY_PAGE_SIZE >= total)
      throw new Error('页码超出范围')
    const rows = JSON.parse(await readFile(join(job.directory, table + '-' + index + '.json'), 'utf8'))
    return { trades: [], fills: [], decisions: [], [table]: rows }
  }
}

function invokeStudy<T>(workspace: string, body: object, signal: AbortSignal, directory?: string, progress?: Progress): Promise<T> {
  signal.throwIfAborted()
  const env = getStatus().env
  if (!env.gateOpen || !env.selectedPython) throw new Error('请先配置 Python SDK')
  // Isolated Python ignores PYTHONUTF8 and PYTHONIOENCODING, including on Windows pipes.
  const args = ['-I', '-X', 'utf8', '-B', '-m', 'hivelogic.study', workspace]
  if (directory) args.push(directory, String(STUDY_PAGE_SIZE))
  const proc = spawn(env.selectedPython, args, {
    cwd: env.packageRoot ?? undefined,
    env: pythonProcessEnv(),
    windowsHide: true,
    stdio: 'pipe'
  })
  return new Promise((resolve, reject) => {
    let output = ''
    let error = ''
    const stop = () => { proc.kill('SIGKILL') }
    signal.addEventListener('abort', stop, { once: true })
    proc.on('error', reject)
    proc.stdin.on('error', e => { if (!error) error = e.message })
    proc.stdout.setEncoding('utf8').on('data', chunk => {
      output += chunk
      let match
      while ((match = /^progress (\d+) (\d+)\r?\n/.exec(output))) {
        progress?.(Number(match[1]), Number(match[2]))
        output = output.slice(match[0].length)
      }
      if (output.length > 2_000_000) {
        error = '回测摘要超出大小限制'
        stop()
      }
    })
    proc.stderr.setEncoding('utf8').on('data', chunk => { error = (error + chunk).slice(-1800) })
    proc.on('close', code => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) return reject(signal.reason)
      if (code !== 0) return reject(new Error(error || '回测进程中断'))
      try { resolve(JSON.parse(output)) } catch { reject(new Error('回测报告格式错误')) }
    })
    proc.stdin.end(JSON.stringify(body))
  })
}

import { ApplicationError, tools, type Output } from '../../shared/application/contract'
import type { Request, LabReply } from '../../shared/application/bridge'
import { Copies } from './copies'
import { Jobs } from './jobs'

export class Lab {
  private copies?: Copies
  private jobs: Jobs
  constructor(python: () => string | null) { this.jobs = new Jobs(python) }

  handle(request: Request, root: string, path: string, version: string, page?: Output<'market_bars'>): LabReply {
    const { name, args } = request
    try {
      if (Date.now() >= request.deadline) throw new ApplicationError('TIMEOUT','请求已过期')
      switch (name) {
        case 'workspace_patch': {
          const a = tools.workspace_patch.input.parse(args)
          if (a.version !== version) throw new ApplicationError('VERSION_CONFLICT','磁盘版本不符')
          this.copies ??= new Copies()
          return { ok:true, data: a.action === 'preview'
            ? this.copies.preview(root,path,version,a.find,a.replace)
            : this.copies.commit(a.changeId,a.version,false) }
        }
        case 'change_revert': {
          const a = tools.change_revert.input.parse(args)
          if (!this.copies) break
          return { ok:true,data:this.copies.commit(a.changeId,a.version,true) }
        }
        case 'indicator_run':
        case 'study_run': {
          const a = tools[name].input.parse(args)
          const source = 'changeId' in a ? this.copies?.applied(a.changeId) : undefined
          return { ok:true,...this.jobs.start(a,tools.market_bars.output.parse(page),source) }
        }
        case 'run_get':
        case 'run_cancel': {
          const {runId} = tools[name].input.parse(args)
          return { ok:true,...this.jobs.get(runId,name === 'run_cancel') }
        }
      }
      throw new ApplicationError('STALE_REF','副本不可用')
    } catch (error) {
      const {code,message} = error instanceof ApplicationError ? error : new ApplicationError('INVALID_DATA','文件或运行输入不可用')
      return { ok:false,error:{code,message,retryable:code === 'NOT_READY'} }
    }
  }

  close() {
    this.jobs.close()
    this.copies?.close()
  }
}

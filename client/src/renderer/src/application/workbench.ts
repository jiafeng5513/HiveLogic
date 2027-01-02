import { ReportAccess } from './reports'
import { DocumentAccess } from './documents'
import { tools, type Result, type Tool } from '../../../shared/application/contract'
import type { Request } from '../../../shared/application/bridge'
import { mountSeries, mountTaskLayer } from './taskLayer'
import { indicatorEvidence } from '../python/orchestrator'
import { watch } from 'vue'
import { ApplicationError, type Permission } from '../../../shared/application/contract'
import { tabsStore } from '../stores/tabs'
import { workspaceStore } from '../stores/workspace'
import { chartHosts } from '../stores/chartHosts'
import { ApplicationSession } from './session'

const instanceId = crypto.randomUUID()
let workspaceEpoch = 0
const epochs = new WeakMap<object, number>()

// Lifetime is bound to the workspace that granted access, including same-path reopen.
export function openApplication(permissions: Permission[] = ['read']) {
  const workspace = workspaceStore.state.current
  if (!workspace) throw new Error('请先打开工作区')
  if (!epochs.has(workspace)) epochs.set(workspace, ++workspaceEpoch)
  // Mount happens synchronously in session.call. Capture only that call's
  // frame, so a follow-up clear cannot overtake the first canvas paint.
  let pending: { frame?: Promise<boolean> } | undefined
  const session = new ApplicationSession({
    open: market => {
      if (tabsStore.state.aliveChartIds.length >= tabsStore.MAX_ALIVE_CHARTS)
        throw new ApplicationError('LIMIT_EXCEEDED', '新开图表会挤出已挂载图表，请先关闭一个图表')
      return tabsStore.openChartTab(market.symbol, { ...market, forceNew: true, focus: true })
    },
    mount(chart, drawings) {
      if (!pending) return mountTaskLayer(chart, drawings)
      let painted!: (value: boolean) => void
      pending.frame = new Promise(resolve => { painted = resolve })
      return mountTaskLayer(chart, drawings, painted)
    },
    evidence: indicatorEvidence,
    tabs: () => tabsStore.chartTabs.value,
    activeTab: () => tabsStore.state.activeTabId,
    host: id => chartHosts.get(id)
  }, permissions, Date.now, instanceId, epochs.get(workspace))
  const reports = new ReportAccess(session, workspace.path)
  const documents = new DocumentAccess()
  let closed = false
  async function dispatch({ id, name, args, profile, deadline }: Request): Promise<Result<Tool>> {
    try {
      if (closed || !permissions.includes('read') || !permissions.includes(tools[name].permission) ||
          (name === 'study_locate' && !permissions.includes('reports')))
        throw new ApplicationError('PERMISSION_DENIED', '未授权')
      let data: unknown
      switch (name) {
        case 'workspace_patch':
        case 'change_revert':
        case 'study_run':
        case 'indicator_run':
        case 'run_cancel':
        case 'run_get': {
          const doc = name === 'workspace_patch' || name === 'change_revert' || name === 'indicator_run'
            ? await documents.editable(profile) : undefined
          const page = name === 'indicator_run' || name === 'study_run'
            ? session.labTarget(tools[name].input.parse(args)).page : undefined
          if (closed || Date.now() >= deadline) throw new ApplicationError('STALE_REF', '授权已过期')
          const result = await window.api.bridge.lab(id, profile, workspace!.path, doc?.path ?? '', doc?.version ?? '', page)
          if (!result.ok) return result
          data = result.data
          if (name === 'run_get' && result.series && !closed) {
            const run = tools.run_get.output.parse(data)
            const { binding, page } = session.labTarget(run)
            let layer = binding.results.get(run.runId)
            if (!layer) {
              layer = mountSeries(binding.chart, page.bars, result.series)
              binding.results.set(run.runId, layer)
            }
            run.rendered = await layer.painted
            data = run
          }
          break
        }
        case 'drawing_apply': {
          if (Date.now() >= deadline) throw new ApplicationError('STALE_REF', '请求已过期')
          const batch: { frame?: Promise<boolean> } = {}
          pending = batch
          let result
          try { result = session.call(name, args) }
          finally { pending = undefined }
          // A replay or a rejected request did not mount a new layer.
          if (result.ok && batch.frame && !await batch.frame)
            throw new ApplicationError('STALE_REF', '图层已移除')
          return result
        }
        case 'market_bars': {
          const input = tools.market_bars.input.parse(args)
          if (!('snapshotRef' in input) || !input.snapshotRef.startsWith('report-')) return session.call(name, input)
          data = reports.snapshot(input.snapshotRef, input.cursor)
          break
        }
        case 'study_list': data = reports.list(); break
        case 'study_query': data = await reports.query(tools.study_query.input.parse(args)); break
        case 'study_locate': data = reports.locate(tools.study_locate.input.parse(args)); break
        case 'editor_context':
        case 'workspace_read': data = await documents.read(profile, name, tools[name].input.parse(args).path); break
        case 'diagnostics_list': data = await documents.read(profile, name, undefined, tools.diagnostics_list.input.parse(args).contextRef); break
        default: return session.call(name, args)
      }
      if (closed || Date.now() >= deadline) throw new ApplicationError('STALE_REF', '请求已过期')
      return { ok: true, data: tools[name].output.parse(data), requestId: 'requestId' in args ? args.requestId : undefined }
    } catch (e) {
      const { code, message } = e instanceof ApplicationError ? e : new ApplicationError('INVALID_DATA', '上下文无法读取')
      return { ok: false, error: { code, message, retryable: code === 'NOT_READY' } }
    }
  }
  const stop = watch(() => workspaceStore.state.current, () => close(), { flush: 'sync' })
  function close() {
    closed = true
    stop()
    session.close()
  }
  return { call: session.call.bind(session), close, dispatch, reports, documents }
}

import { mountTaskLayer } from './taskLayer'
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
  const session = new ApplicationSession({
    open: market => {
      if (tabsStore.state.aliveChartIds.length >= tabsStore.MAX_ALIVE_CHARTS)
        throw new ApplicationError('LIMIT_EXCEEDED', '新开图表会挤出已挂载图表，请先关闭一个图表')
      return tabsStore.openChartTab(market.symbol, { ...market, forceNew: true, focus: true })
    },
    mount: mountTaskLayer,
    evidence: indicatorEvidence,
    tabs: () => tabsStore.chartTabs.value,
    activeTab: () => tabsStore.state.activeTabId,
    host: id => chartHosts.get(id)
  }, permissions, Date.now, instanceId, epochs.get(workspace))
  const stop = watch(() => workspaceStore.state.current, () => close(), { flush: 'sync' })
  function close() {
    stop()
    session.close()
  }
  return { call: session.call.bind(session), close }
}

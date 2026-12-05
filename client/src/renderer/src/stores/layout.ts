import { reactive, readonly } from 'vue'

type LayoutState = {
  leftTab: 'watchlist' | 'indicators'
  bottomTab: 'editor' | 'logs'
  logs: string[]
}

const state = reactive<LayoutState>({
  leftTab: 'watchlist',
  bottomTab: 'editor',
  logs: ['[app] HiveLogic client started']
})

function setLeftTab(tab: LayoutState['leftTab']): void {
  state.leftTab = tab
}

function setBottomTab(tab: LayoutState['bottomTab']): void {
  state.bottomTab = tab
}

function appendLog(line: string): void {
  const stamp = new Date().toLocaleTimeString()
  state.logs = [...state.logs.slice(-199), `[${stamp}] ${line}`]
}

export const layoutStore = {
  state: readonly(state),
  setLeftTab,
  setBottomTab,
  appendLog
}

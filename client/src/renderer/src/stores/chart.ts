import { computed, reactive, readonly } from 'vue'
import { layoutStore } from './layout'

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d'

export type IndicatorSpec = {
  id: string
  params?: Record<string, number | string>
  /** TradeCanvas pane side for separate indicators */
  position?: 'top' | 'bottom' | 'left' | 'right'
}

type ChartState = {
  symbol: string
  timeframe: Timeframe
  watchlist: string[]
  indicators: IndicatorSpec[]
  feedStatus: 'connecting' | 'live' | 'idle' | 'error'
  lastBarTime: number | null
}

const defaults: ChartState = {
  symbol: 'BTCUSDT',
  timeframe: '1h',
  watchlist: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'],
  indicators: [{ id: 'ema', params: { period: 21 } }],
  feedStatus: 'connecting',
  lastBarTime: null
}

const state = reactive<ChartState>({ ...defaults })

function setSymbol(symbol: string): void {
  state.symbol = symbol.toUpperCase()
  if (!state.watchlist.includes(state.symbol)) {
    state.watchlist = [state.symbol, ...state.watchlist]
  }
}

function setTimeframe(tf: Timeframe): void {
  state.timeframe = tf
}

function addIndicator(spec: IndicatorSpec): void {
  const exists = state.indicators.some(
    (item) => item.id === spec.id && JSON.stringify(item.params) === JSON.stringify(spec.params)
  )
  if (!exists) state.indicators = [...state.indicators, spec]
}

function removeIndicator(index: number): void {
  state.indicators = state.indicators.filter((_, i) => i !== index)
}

function updateIndicatorParam(index: number, key: string, value: number): void {
  const next = state.indicators.map((item, i) => {
    if (i !== index) return item
    return { ...item, params: { ...item.params, [key]: value } }
  })
  state.indicators = next
}

/** Opens/closes the right IdeDock; focuses params when opening. */
function toggleRightPanel(): void {
  const willOpen = !layoutStore.state.rightOpen
  layoutStore.toggleRight()
  if (willOpen) layoutStore.openParamsPanel()
}

function setFeedStatus(status: ChartState['feedStatus']): void {
  state.feedStatus = status
}

function setLastBarTime(time: number | null): void {
  state.lastBarTime = time
}

/** @deprecated pane sizes live in layoutStore; kept for call-site compat. */
function setPaneSizes(partial: {
  leftSize?: number
  rightSize?: number
  bottomSize?: number
}): void {
  layoutStore.setPaneSizes(partial)
}

const freshnessLabel = computed(() => {
  if (!state.lastBarTime) return '等待数据'
  const ageSec = Math.max(0, Math.floor((Date.now() - state.lastBarTime) / 1000))
  if (ageSec < 5) return '刚更新'
  if (ageSec < 60) return `${ageSec}s 前`
  return `${Math.floor(ageSec / 60)}m 前`
})

export const chartStore = {
  state: readonly(state),
  freshnessLabel,
  setSymbol,
  setTimeframe,
  addIndicator,
  removeIndicator,
  updateIndicatorParam,
  toggleRightPanel,
  setFeedStatus,
  setLastBarTime,
  setPaneSizes
}

export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d']

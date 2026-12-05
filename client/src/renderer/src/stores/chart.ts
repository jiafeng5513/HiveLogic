import { computed, reactive, readonly } from 'vue'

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
  rightPanelOpen: boolean
  feedStatus: 'connecting' | 'live' | 'idle' | 'error'
  lastBarTime: number | null
  leftSize: number
  rightSize: number
  bottomSize: number
}

const LAYOUT_KEY = 'hivelogic.layout'

const defaults: ChartState = {
  symbol: 'BTCUSDT',
  timeframe: '1h',
  watchlist: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'],
  indicators: [{ id: 'ema', params: { period: 21 } }],
  rightPanelOpen: false,
  feedStatus: 'connecting',
  lastBarTime: null,
  leftSize: 18,
  rightSize: 18,
  bottomSize: 28
}

function loadLayout(): Partial<ChartState> {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY)
    if (!raw) return {}
    return JSON.parse(raw) as Partial<ChartState>
  } catch {
    return {}
  }
}

const saved = loadLayout()
const state = reactive<ChartState>({
  ...defaults,
  leftSize: saved.leftSize ?? defaults.leftSize,
  rightSize: saved.rightSize ?? defaults.rightSize,
  bottomSize: saved.bottomSize ?? defaults.bottomSize,
  rightPanelOpen: saved.rightPanelOpen ?? defaults.rightPanelOpen
})

function persistLayout(): void {
  localStorage.setItem(
    LAYOUT_KEY,
    JSON.stringify({
      leftSize: state.leftSize,
      rightSize: state.rightSize,
      bottomSize: state.bottomSize,
      rightPanelOpen: state.rightPanelOpen
    })
  )
}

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

function toggleRightPanel(): void {
  state.rightPanelOpen = !state.rightPanelOpen
  persistLayout()
}

function setFeedStatus(status: ChartState['feedStatus']): void {
  state.feedStatus = status
}

function setLastBarTime(time: number | null): void {
  state.lastBarTime = time
}

function setPaneSizes(partial: {
  leftSize?: number
  rightSize?: number
  bottomSize?: number
}): void {
  if (partial.leftSize != null) state.leftSize = partial.leftSize
  if (partial.rightSize != null) state.rightSize = partial.rightSize
  if (partial.bottomSize != null) state.bottomSize = partial.bottomSize
  persistLayout()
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

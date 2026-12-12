import { computed, reactive, readonly } from 'vue'
import { layoutStore } from './layout'
import { requestWorkspaceUiPersist } from '../utils/workspaceUiPersist'
import {
  MARKET_LABEL,
  normalizeMarket,
  normalizeWatchlistItem,
  watchlistKey,
  type MarketKind,
  type WatchlistItem
} from '../market/types'

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d'

export type IndicatorSpec = {
  id: string
  params?: Record<string, number | string>
  /** TradeCanvas pane side for separate indicators */
  position?: 'top' | 'bottom' | 'left' | 'right'
}

type ChartState = {
  symbol: string
  market: MarketKind
  timeframe: Timeframe
  watchlist: WatchlistItem[]
  indicators: IndicatorSpec[]
  feedStatus: 'connecting' | 'live' | 'idle' | 'error'
  lastBarTime: number | null
}

const DEFAULT_WATCHLIST: WatchlistItem[] = [
  { symbol: 'BTCUSDT', market: 'spot' },
  { symbol: 'ETHUSDT', market: 'spot' },
  { symbol: 'SOLUSDT', market: 'spot' },
  { symbol: 'BNBUSDT', market: 'spot' }
]

const defaults: ChartState = {
  symbol: 'BTCUSDT',
  market: 'spot',
  timeframe: '1h',
  watchlist: [...DEFAULT_WATCHLIST],
  indicators: [{ id: 'ema', params: { period: 21 } }],
  feedStatus: 'connecting',
  lastBarTime: null
}

const state = reactive<ChartState>({
  ...defaults,
  watchlist: [...DEFAULT_WATCHLIST]
})

function persistWatchlist(): void {
  requestWorkspaceUiPersist()
}

function setSymbol(symbol: string, market: MarketKind = state.market): void {
  state.symbol = symbol.toUpperCase()
  state.market = normalizeMarket(market)
  const item: WatchlistItem = { symbol: state.symbol, market: state.market }
  if (!state.watchlist.some((w) => watchlistKey(w) === watchlistKey(item))) {
    state.watchlist = [item, ...state.watchlist]
    persistWatchlist()
  }
}

function isInWatchlist(symbol: string, market: MarketKind = 'spot'): boolean {
  const key = watchlistKey({ symbol: symbol.trim().toUpperCase(), market })
  return state.watchlist.some((w) => watchlistKey(w) === key)
}

function addToWatchlist(symbol: string, market: MarketKind = 'spot'): void {
  const item: WatchlistItem = {
    symbol: symbol.trim().toUpperCase(),
    market: normalizeMarket(market)
  }
  if (!item.symbol || isInWatchlist(item.symbol, item.market)) return
  state.watchlist = [item, ...state.watchlist]
  persistWatchlist()
  layoutStore.appendLog(`自选 + ${MARKET_LABEL[item.market]} ${item.symbol}`)
}

function removeFromWatchlist(symbol: string, market: MarketKind = 'spot'): void {
  const key = watchlistKey({ symbol: symbol.trim().toUpperCase(), market })
  if (!state.watchlist.some((w) => watchlistKey(w) === key)) return
  state.watchlist = state.watchlist.filter((w) => watchlistKey(w) !== key)
  persistWatchlist()
  layoutStore.appendLog(`自选 − ${MARKET_LABEL[market]} ${symbol.trim().toUpperCase()}`)
}

function toggleWatchlist(symbol: string, market: MarketKind = 'spot'): boolean {
  if (isInWatchlist(symbol, market)) {
    removeFromWatchlist(symbol, market)
    return false
  }
  addToWatchlist(symbol, market)
  return true
}

function setWatchlist(items: unknown[]): void {
  const next: WatchlistItem[] = []
  const seen = new Set<string>()
  for (const raw of items) {
    const item = normalizeWatchlistItem(raw)
    if (!item) continue
    const key = watchlistKey(item)
    if (seen.has(key)) continue
    seen.add(key)
    next.push(item)
  }
  state.watchlist = next
}

function exportWatchlist(): WatchlistItem[] {
  return state.watchlist.map((w) => ({ ...w }))
}

/** Symbol strings for TradeCanvas toolbar seed (market-agnostic). */
function watchlistSymbols(): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const w of state.watchlist) {
    if (seen.has(w.symbol)) continue
    seen.add(w.symbol)
    out.push(w.symbol)
  }
  return out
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

/** @deprecated Prefer layoutStore.toggleParamsPanel — params live in the left dock. */
function toggleRightPanel(): void {
  layoutStore.toggleParamsPanel()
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
  isInWatchlist,
  addToWatchlist,
  removeFromWatchlist,
  toggleWatchlist,
  setWatchlist,
  exportWatchlist,
  watchlistSymbols,
  addIndicator,
  removeIndicator,
  updateIndicatorParam,
  toggleRightPanel,
  setFeedStatus,
  setLastBarTime,
  setPaneSizes
}

export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d']

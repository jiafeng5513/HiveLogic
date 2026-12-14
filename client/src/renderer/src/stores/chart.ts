import { computed, reactive, readonly } from 'vue'
import { layoutStore } from './layout'
import { requestWorkspaceUiPersist } from '../utils/workspaceUiPersist'
import {
  EXCHANGE_LABEL,
  PRODUCT_LABEL,
  instrumentKey,
  normalizeExchange,
  normalizeProduct,
  normalizeWatchlistItem,
  type ExchangeId,
  type ProductKind,
  type WatchlistItem
} from '../market/types'

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d'

export type IndicatorSpec = {
  id: string
  params?: Record<string, number | string>
  position?: 'top' | 'bottom' | 'left' | 'right'
}

type ChartState = {
  symbol: string
  exchange: ExchangeId
  product: ProductKind
  timeframe: Timeframe
  watchlist: WatchlistItem[]
  indicators: IndicatorSpec[]
  feedStatus: 'connecting' | 'live' | 'idle' | 'error'
  lastBarTime: number | null
}

const DEFAULT_WATCHLIST: WatchlistItem[] = [
  { exchange: 'binance', product: 'spot', symbol: 'BTCUSDT' },
  { exchange: 'binance', product: 'spot', symbol: 'ETHUSDT' },
  { exchange: 'binance', product: 'spot', symbol: 'SOLUSDT' },
  { exchange: 'binance', product: 'spot', symbol: 'BNBUSDT' }
]

const state = reactive<ChartState>({
  symbol: 'BTCUSDT',
  exchange: 'binance',
  product: 'spot',
  timeframe: '1h',
  watchlist: [...DEFAULT_WATCHLIST],
  indicators: [{ id: 'ema', params: { period: 21 } }],
  feedStatus: 'connecting',
  lastBarTime: null
})

function persistWatchlist(): void {
  requestWorkspaceUiPersist()
}

function setSymbol(
  symbol: string,
  product: ProductKind = state.product,
  exchange: ExchangeId = state.exchange
): void {
  state.symbol = symbol.toUpperCase()
  state.product = normalizeProduct(product)
  state.exchange = normalizeExchange(exchange)
  const item: WatchlistItem = {
    symbol: state.symbol,
    product: state.product,
    exchange: state.exchange
  }
  if (!state.watchlist.some((w) => instrumentKey(w) === instrumentKey(item))) {
    state.watchlist = [item, ...state.watchlist]
    persistWatchlist()
  }
}

function isInWatchlist(
  symbol: string,
  product: ProductKind = 'spot',
  exchange: ExchangeId = 'binance'
): boolean {
  const key = instrumentKey({
    symbol: symbol.trim().toUpperCase(),
    product,
    exchange
  })
  return state.watchlist.some((w) => instrumentKey(w) === key)
}

function addToWatchlist(
  symbol: string,
  product: ProductKind = 'spot',
  exchange: ExchangeId = 'binance',
  opts?: { isTradFi?: boolean }
): void {
  const item: WatchlistItem = {
    symbol: symbol.trim().toUpperCase(),
    product: normalizeProduct(product),
    exchange: normalizeExchange(exchange)
  }
  if (opts?.isTradFi) item.isTradFi = true
  if (!item.symbol || isInWatchlist(item.symbol, item.product, item.exchange)) return
  state.watchlist = [item, ...state.watchlist]
  persistWatchlist()
  const tradfiBit = item.isTradFi ? ' TradFi' : ''
  layoutStore.appendLog(
    `自选 + ${EXCHANGE_LABEL[item.exchange]} ${PRODUCT_LABEL[item.product]}${tradfiBit} ${item.symbol}`
  )
}

function removeFromWatchlist(
  symbol: string,
  product: ProductKind = 'spot',
  exchange: ExchangeId = 'binance'
): void {
  const key = instrumentKey({
    symbol: symbol.trim().toUpperCase(),
    product,
    exchange
  })
  if (!state.watchlist.some((w) => instrumentKey(w) === key)) return
  state.watchlist = state.watchlist.filter((w) => instrumentKey(w) !== key)
  persistWatchlist()
  layoutStore.appendLog(
    `自选 − ${EXCHANGE_LABEL[exchange]} ${PRODUCT_LABEL[product]} ${symbol.trim().toUpperCase()}`
  )
}

function toggleWatchlist(
  symbol: string,
  product: ProductKind = 'spot',
  exchange: ExchangeId = 'binance',
  opts?: { isTradFi?: boolean }
): boolean {
  if (isInWatchlist(symbol, product, exchange)) {
    removeFromWatchlist(symbol, product, exchange)
    return false
  }
  addToWatchlist(symbol, product, exchange, opts)
  return true
}

function setWatchlist(items: unknown[]): void {
  const next: WatchlistItem[] = []
  const seen = new Set<string>()
  for (const raw of items) {
    const item = normalizeWatchlistItem(raw)
    if (!item) continue
    const key = instrumentKey(item)
    if (seen.has(key)) continue
    seen.add(key)
    next.push(item)
  }
  state.watchlist = next
}

function exportWatchlist(): WatchlistItem[] {
  return state.watchlist.map((w) => ({ ...w }))
}

function watchlistSymbols(): string[] {
  return watchlistSymbolsFor(null, null)
}

function watchlistSymbolsFor(exchange: ExchangeId | null, product: ProductKind | null): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const w of state.watchlist) {
    if (exchange && w.exchange !== exchange) continue
    if (product && w.product !== product) continue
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

function toggleRightPanel(): void {
  layoutStore.toggleParamsPanel()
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
  watchlistSymbolsFor,
  addIndicator,
  removeIndicator,
  updateIndicatorParam,
  toggleRightPanel,
  setFeedStatus,
  setLastBarTime,
  setPaneSizes
}

export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d']

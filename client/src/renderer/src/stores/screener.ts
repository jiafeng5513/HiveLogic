import { computed, reactive, readonly } from 'vue'
import {
  fetchMarketUniverse,
  getMarketUniverseFetchedAt,
  type MarketSymbolRow
} from '../market/universe'
import type { ExchangeId, ProductKind } from '../market/types'

export type ScreenerExchangeFilter = ExchangeId | 'ALL'
export type ScreenerProductFilter = ProductKind | 'ALL'
export type ScreenerQuoteFilter = 'USDT' | 'USD' | 'BTC' | 'ETH' | 'ALL'
export type ScreenerAssetFilter = 'ALL' | 'crypto' | 'tradfi'

export type ScreenerSortKey = 'symbol' | 'lastPrice' | 'priceChangePercent' | 'quoteVolume'
export type ScreenerSortDir = 'asc' | 'desc'

const PAGE_SIZE = 80

type ScreenerState = {
  query: string
  exchangeFilter: ScreenerExchangeFilter
  productFilter: ScreenerProductFilter
  quoteFilter: ScreenerQuoteFilter
  assetFilter: ScreenerAssetFilter
  sortKey: ScreenerSortKey
  sortDir: ScreenerSortDir
  rows: MarketSymbolRow[]
  loading: boolean
  error: string | null
  lastUpdated: number | null
  page: number
}

const state = reactive<ScreenerState>({
  query: '',
  exchangeFilter: 'binance',
  productFilter: 'spot',
  quoteFilter: 'USDT',
  assetFilter: 'ALL',
  sortKey: 'quoteVolume',
  sortDir: 'desc',
  rows: [],
  loading: false,
  error: null,
  lastUpdated: null,
  page: 0
})

let loadSeq = 0

function setQuery(q: string): void {
  state.query = q
  state.page = 0
}

function setExchangeFilter(f: ScreenerExchangeFilter): void {
  state.exchangeFilter = f
  applyQuoteDefaults('exchange')
  state.page = 0
}

function setProductFilter(f: ScreenerProductFilter): void {
  state.productFilter = f
  applyQuoteDefaults('product')
  state.page = 0
}

function setQuoteFilter(f: ScreenerQuoteFilter): void {
  if (state.productFilter === 'coinm') {
    state.quoteFilter = 'USD'
    state.page = 0
    return
  }
  state.quoteFilter = f
  state.page = 0
}

function setAssetFilter(f: ScreenerAssetFilter): void {
  state.assetFilter = f
  state.page = 0
}

/** Coin-m → hard lock USD; switching product → default USDT; leave BTC selectable. */
function applyQuoteDefaults(reason: 'exchange' | 'product'): void {
  if (state.productFilter === 'coinm') {
    state.quoteFilter = 'USD'
    return
  }
  if (reason === 'product' && (state.productFilter === 'usdm' || state.productFilter === 'spot')) {
    state.quoteFilter = 'USDT'
    return
  }
  if (state.quoteFilter === 'USD') state.quoteFilter = 'USDT'
}

function setSort(key: ScreenerSortKey): void {
  if (state.sortKey === key) {
    state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc'
  } else {
    state.sortKey = key
    state.sortDir = key === 'symbol' ? 'asc' : 'desc'
  }
  state.page = 0
}

function setPage(page: number): void {
  state.page = Math.max(0, page)
}

function nextPage(): void {
  state.page += 1
}

function prevPage(): void {
  state.page = Math.max(0, state.page - 1)
}

async function load(force = false): Promise<void> {
  const seq = ++loadSeq
  state.loading = true
  state.error = null
  try {
    const rows = await fetchMarketUniverse({ force })
    if (seq !== loadSeq) return
    state.rows = rows
    state.lastUpdated = getMarketUniverseFetchedAt()
  } catch (err) {
    if (seq !== loadSeq) return
    state.error = err instanceof Error ? err.message : String(err)
  } finally {
    if (seq === loadSeq) state.loading = false
  }
}

function compareNullable(a: number | null, b: number | null, dir: ScreenerSortDir): number {
  if (a == null && b == null) return 0
  if (a == null) return 1
  if (b == null) return -1
  const d = a - b
  return dir === 'asc' ? d : -d
}

const filteredRows = computed(() => {
  const q = state.query.trim().toUpperCase()
  let list = state.rows

  if (state.exchangeFilter !== 'ALL') {
    list = list.filter((r) => r.exchange === state.exchangeFilter)
  }
  if (state.productFilter !== 'ALL') {
    list = list.filter((r) => r.product === state.productFilter)
  }
  if (state.quoteFilter !== 'ALL') {
    list = list.filter((r) => r.quoteAsset === state.quoteFilter)
  }
  if (state.assetFilter === 'tradfi') {
    list = list.filter((r) => r.isTradFi)
  } else if (state.assetFilter === 'crypto') {
    list = list.filter((r) => !r.isTradFi)
  }
  if (q) {
    list = list.filter(
      (r) =>
        r.symbol.toUpperCase().includes(q) ||
        r.baseAsset.toUpperCase().includes(q) ||
        (r.isTradFi && q.length >= 3 && 'TRADFI'.includes(q)) ||
        (r.underlyingType && r.underlyingType.toUpperCase().includes(q)) ||
        (r.contractType && r.contractType.toUpperCase().includes(q))
    )
  }

  const key = state.sortKey
  const dir = state.sortDir
  return [...list].sort((a, b) => {
    if (key === 'symbol') {
      const c = a.symbol.localeCompare(b.symbol)
      return dir === 'asc' ? c : -c
    }
    return compareNullable(a[key], b[key], dir)
  })
})

const pageCount = computed(() =>
  Math.max(1, Math.ceil(filteredRows.value.length / PAGE_SIZE))
)

const pagedRows = computed(() => {
  const maxPage = pageCount.value - 1
  const page = Math.min(state.page, maxPage)
  const start = page * PAGE_SIZE
  return filteredRows.value.slice(start, start + PAGE_SIZE)
})

const safePage = computed(() => Math.min(state.page, pageCount.value - 1))

export const screenerStore = {
  state: readonly(state),
  filteredRows,
  pagedRows,
  pageCount,
  safePage,
  PAGE_SIZE,
  setQuery,
  setExchangeFilter,
  setProductFilter,
  setQuoteFilter,
  setAssetFilter,
  setSort,
  setPage,
  nextPage,
  prevPage,
  load
}

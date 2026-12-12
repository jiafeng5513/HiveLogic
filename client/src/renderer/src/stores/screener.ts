import { computed, reactive, readonly } from 'vue'
import {
  fetchMarketUniverse,
  getMarketUniverseFetchedAt,
  type MarketSymbolRow
} from '../market/binanceUniverse'
import type { MarketKind } from '../market/types'

export type ScreenerQuoteFilter = 'USDT' | 'USD' | 'BTC' | 'ETH' | 'ALL'

export type ScreenerMarketFilter = MarketKind | 'ALL'

export type ScreenerSortKey = 'symbol' | 'lastPrice' | 'priceChangePercent' | 'quoteVolume'

export type ScreenerSortDir = 'asc' | 'desc'

const PAGE_SIZE = 80

type ScreenerState = {
  query: string
  quoteFilter: ScreenerQuoteFilter
  marketFilter: ScreenerMarketFilter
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
  quoteFilter: 'USDT',
  marketFilter: 'spot',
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

function setQuoteFilter(f: ScreenerQuoteFilter): void {
  // COIN-M pairs are USD-quoted only — keep filter locked.
  if (state.marketFilter === 'coinm') {
    state.quoteFilter = 'USD'
    state.page = 0
    return
  }
  state.quoteFilter = f
  state.page = 0
}

function setMarketFilter(f: ScreenerMarketFilter): void {
  state.marketFilter = f
  if (f === 'coinm') {
    // COIN-M is USD-quoted only — hard lock.
    state.quoteFilter = 'USD'
  } else if (f === 'usdm') {
    // USDT-M is almost all USDT; default USDT but keep BTC / 全部计价 usable (e.g. ETHBTC).
    state.quoteFilter = 'USDT'
  } else if (f === 'spot') {
    state.quoteFilter = 'USDT'
  } else if (state.quoteFilter === 'USD') {
    // Leaving coin-m into「全部市场」: drop USD-only default.
    state.quoteFilter = 'USDT'
  }
  state.page = 0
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

function compareNullable(
  a: number | null,
  b: number | null,
  dir: ScreenerSortDir
): number {
  if (a == null && b == null) return 0
  if (a == null) return 1
  if (b == null) return -1
  const d = a - b
  return dir === 'asc' ? d : -d
}

const filteredRows = computed(() => {
  const q = state.query.trim().toUpperCase()
  let list = state.rows

  if (state.marketFilter !== 'ALL') {
    list = list.filter((r) => r.market === state.marketFilter)
  }
  if (state.quoteFilter !== 'ALL') {
    list = list.filter((r) => r.quoteAsset === state.quoteFilter)
  }
  if (q) {
    list = list.filter(
      (r) =>
        r.symbol.includes(q) ||
        r.baseAsset.toUpperCase().includes(q) ||
        (r.contractType && r.contractType.toUpperCase().includes(q))
    )
  }

  const key = state.sortKey
  const dir = state.sortDir
  const sorted = [...list].sort((a, b) => {
    if (key === 'symbol') {
      const c = a.symbol.localeCompare(b.symbol)
      return dir === 'asc' ? c : -c
    }
    return compareNullable(a[key], b[key], dir)
  })
  return sorted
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
  setQuoteFilter,
  setMarketFilter,
  setSort,
  setPage,
  nextPage,
  prevPage,
  load
}

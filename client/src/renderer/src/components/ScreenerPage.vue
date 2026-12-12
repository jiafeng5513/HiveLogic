<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import {
  screenerStore,
  type ScreenerMarketFilter,
  type ScreenerQuoteFilter,
  type ScreenerSortKey
} from '../stores/screener'
import { chartStore } from '../stores/chart'
import { tabsStore } from '../stores/tabs'
import { MARKET_LABEL, type MarketKind } from '../market/types'
import type { MarketSymbolRow } from '../market/binanceUniverse'

const MARKETS: { id: ScreenerMarketFilter; label: string }[] = [
  { id: 'spot', label: '现货' },
  { id: 'usdm', label: 'U本位' },
  { id: 'coinm', label: '币本位' },
  { id: 'ALL', label: '全部市场' }
]

const QUOTES: { id: ScreenerQuoteFilter; label: string }[] = [
  { id: 'USDT', label: 'USDT' },
  { id: 'USD', label: 'USD' },
  { id: 'BTC', label: 'BTC' },
  { id: 'ETH', label: 'ETH' },
  { id: 'ALL', label: '全部计价' }
]

const COLUMNS: { key: ScreenerSortKey; label: string; align?: 'right' }[] = [
  { key: 'symbol', label: '代号' },
  { key: 'lastPrice', label: '最新价', align: 'right' },
  { key: 'priceChangePercent', label: '24h%', align: 'right' },
  { key: 'quoteVolume', label: '成交额', align: 'right' }
]

onMounted(() => {
  if (!screenerStore.state.rows.length && !screenerStore.state.loading) {
    void screenerStore.load(false)
  }
})

watch(
  () => screenerStore.pageCount.value,
  (count) => {
    if (screenerStore.state.page >= count) screenerStore.setPage(Math.max(0, count - 1))
  }
)

const updatedLabel = computed(() => {
  const t = screenerStore.state.lastUpdated
  if (!t) return ''
  return new Date(t).toLocaleTimeString()
})

const rangeLabel = computed(() => {
  const total = screenerStore.filteredRows.value.length
  if (!total) return '0'
  const page = screenerStore.safePage.value
  const size = screenerStore.PAGE_SIZE
  const from = page * size + 1
  const to = Math.min(total, (page + 1) * size)
  return `${from}–${to} / ${total}`
})

function formatPrice(n: number | null): string {
  if (n == null) return '—'
  if (n >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: 2 })
  if (n >= 1) return n.toLocaleString(undefined, { maximumFractionDigits: 4 })
  return n.toLocaleString(undefined, { maximumFractionDigits: 8 })
}

function formatPct(n: number | null): string {
  if (n == null) return '—'
  const sign = n > 0 ? '+' : ''
  return `${sign}${n.toFixed(2)}%`
}

function formatVol(n: number | null): string {
  if (n == null) return '—'
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`
  return n.toFixed(0)
}

function pctClass(n: number | null): string {
  if (n == null || n === 0) return ''
  return n > 0 ? 'up' : 'down'
}

function sortMark(key: ScreenerSortKey): string {
  if (screenerStore.state.sortKey !== key) return ''
  return screenerStore.state.sortDir === 'asc' ? ' ↑' : ' ↓'
}

function openChart(row: MarketSymbolRow): void {
  tabsStore.openChartFromScreener(row.symbol, row.market)
}

function onRowDblClick(row: MarketSymbolRow): void {
  openChart(row)
}

function toggleStar(row: MarketSymbolRow, event: Event): void {
  event.stopPropagation()
  chartStore.toggleWatchlist(row.symbol, row.market)
}

function rowKey(row: MarketSymbolRow): string {
  return `${row.market}:${row.symbol}`
}

function marketTag(market: MarketKind): string {
  return MARKET_LABEL[market]
}

function starred(row: MarketSymbolRow): boolean {
  return chartStore.isInWatchlist(row.symbol, row.market)
}
</script>

<template>
  <section class="screener">
    <header class="toolbar">
      <input
        class="search"
        type="search"
        placeholder="搜索代号 / base…"
        :value="screenerStore.state.query"
        @input="screenerStore.setQuery(($event.target as HTMLInputElement).value)"
      />
      <div class="quotes" role="group" aria-label="市场">
        <button
          v-for="m in MARKETS"
          :key="m.id"
          type="button"
          class="chip"
          :class="{ active: screenerStore.state.marketFilter === m.id }"
          @click="screenerStore.setMarketFilter(m.id)"
        >
          {{ m.label }}
        </button>
      </div>
      <div class="quotes" role="group" aria-label="计价资产">
        <button
          v-for="q in QUOTES"
          :key="q.id"
          type="button"
          class="chip"
          :class="{ active: screenerStore.state.quoteFilter === q.id }"
          :disabled="screenerStore.state.marketFilter === 'coinm' && q.id !== 'USD'"
          :title="
            screenerStore.state.marketFilter === 'coinm' && q.id !== 'USD'
              ? '币本位仅 USD 计价'
              : undefined
          "
          @click="screenerStore.setQuoteFilter(q.id)"
        >
          {{ q.label }}
        </button>
      </div>
      <div class="toolbar-end">
        <span v-if="updatedLabel" class="muted stamp">更新 {{ updatedLabel }}</span>
        <span class="muted stamp">{{ rangeLabel }}</span>
        <button
          type="button"
          class="btn"
          :disabled="screenerStore.state.loading"
          @click="screenerStore.load(true)"
        >
          {{ screenerStore.state.loading ? '加载中…' : '刷新' }}
        </button>
      </div>
    </header>

    <div v-if="screenerStore.state.error" class="banner error">
      <span>{{ screenerStore.state.error }}</span>
      <button type="button" class="btn" @click="screenerStore.load(true)">重试</button>
    </div>

    <div class="table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th class="col-star" aria-label="自选" />
            <th
              v-for="col in COLUMNS"
              :key="col.key"
              :class="{ right: col.align === 'right', sortable: true }"
              @click="screenerStore.setSort(col.key)"
            >
              {{ col.label }}{{ sortMark(col.key) }}
            </th>
            <th class="col-action" />
          </tr>
        </thead>
        <tbody>
          <tr v-if="screenerStore.state.loading && !screenerStore.state.rows.length">
            <td colspan="6" class="empty muted">正在拉取 Binance 现货 / 合约列表…</td>
          </tr>
          <tr v-else-if="!screenerStore.pagedRows.value.length">
            <td colspan="6" class="empty muted">
              {{ screenerStore.state.error ? '加载失败' : '无匹配标的' }}
            </td>
          </tr>
          <tr
            v-for="row in screenerStore.pagedRows.value"
            :key="rowKey(row)"
            class="data-row"
            @dblclick="onRowDblClick(row)"
          >
            <td class="col-star">
              <button
                type="button"
                class="star"
                :class="{ on: starred(row) }"
                :title="starred(row) ? '移出自选' : '加入自选'"
                @click="toggleStar(row, $event)"
              >
                {{ starred(row) ? '★' : '☆' }}
              </button>
            </td>
            <td>
              <div class="sym">
                {{ row.symbol }}
                <span class="badge">{{ marketTag(row.market) }}</span>
              </div>
              <div class="muted tiny">
                {{ row.baseAsset }} / {{ row.quoteAsset }}
                <template v-if="row.contractType"> · {{ row.contractType }}</template>
              </div>
            </td>
            <td class="right mono">{{ formatPrice(row.lastPrice) }}</td>
            <td class="right mono" :class="pctClass(row.priceChangePercent)">
              {{ formatPct(row.priceChangePercent) }}
            </td>
            <td class="right mono">{{ formatVol(row.quoteVolume) }}</td>
            <td class="col-action">
              <button type="button" class="link" @click="openChart(row)">开图</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="pager">
      <button
        type="button"
        class="btn"
        :disabled="screenerStore.safePage.value <= 0"
        @click="screenerStore.prevPage()"
      >
        上一页
      </button>
      <span class="muted">
        第 {{ screenerStore.safePage.value + 1 }} / {{ screenerStore.pageCount.value }} 页
      </span>
      <button
        type="button"
        class="btn"
        :disabled="screenerStore.safePage.value >= screenerStore.pageCount.value - 1"
        @click="screenerStore.nextPage()"
      >
        下一页
      </button>
    </footer>
  </section>
</template>

<style scoped>
.screener {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 12px 16px 16px;
  background: var(--bg-app);
  gap: 10px;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.search {
  width: min(240px, 100%);
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.1));
  border-radius: 6px;
  background: var(--bg-panel);
  color: var(--text-primary);
  font-size: 13px;
}

.quotes {
  display: inline-flex;
  gap: 4px;
}

.chip {
  height: 28px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
}

.chip.active {
  background: rgba(55, 148, 255, 0.18);
  color: var(--text-primary);
  border-color: rgba(55, 148, 255, 0.35);
}

.chip:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.toolbar-end {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

.stamp {
  font-size: 12px;
}

.btn {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.12));
  border-radius: 6px;
  background: var(--bg-panel);
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}

.btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 13px;
}

.banner.error {
  background: rgba(255, 80, 80, 0.12);
  color: #ff8f8f;
}

.table-wrap {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
  border-radius: 8px;
  background: var(--bg-panel);
}

.table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  text-align: left;
  padding: 8px 12px;
  background: var(--bg-panel);
  color: var(--text-muted);
  font-weight: 500;
  border-bottom: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
  user-select: none;
}

th.sortable {
  cursor: pointer;
}

th.sortable:hover {
  color: var(--text-primary);
}

th.right,
td.right {
  text-align: right;
}

td {
  padding: 8px 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.04);
  color: var(--text-primary);
}

.data-row {
  cursor: default;
}

.data-row:hover {
  background: rgba(55, 148, 255, 0.08);
}

.col-star {
  width: 36px;
  text-align: center;
  padding-left: 8px;
  padding-right: 4px;
}

.col-action {
  width: 64px;
  text-align: right;
}

.star {
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-size: 14px;
  cursor: pointer;
  line-height: 1;
  padding: 2px 4px;
}

.star.on {
  color: #f0b429;
}

.sym {
  font-weight: 600;
  letter-spacing: 0.2px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.badge {
  font-size: 10px;
  font-weight: 500;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(55, 148, 255, 0.16);
  color: var(--text-muted);
}

.tiny {
  font-size: 11px;
  margin-top: 2px;
}

.mono {
  font-variant-numeric: tabular-nums;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.up {
  color: #3dd68c;
}

.down {
  color: #f07178;
}

.link {
  border: none;
  background: transparent;
  color: #6eb6ff;
  font-size: 12px;
  cursor: pointer;
  padding: 0;
}

.link:hover {
  text-decoration: underline;
}

.empty {
  text-align: center;
  padding: 28px 12px !important;
}

.muted {
  color: var(--text-muted);
}

.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
}
</style>

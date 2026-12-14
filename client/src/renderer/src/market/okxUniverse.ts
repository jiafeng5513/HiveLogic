/** OKX public REST: SPOT + SWAP (linear=U本位, inverse=币本位). */

import { OKX_REST, type ProductKind } from './types'
import type { MarketSymbolRow } from './universeTypes'

type OkxInstrument = {
  instId: string
  instType: string
  baseCcy?: string
  quoteCcy?: string
  settleCcy?: string
  ctType?: string
  state?: string
  uly?: string
  instFamily?: string
  /** 1=crypto; ≥3 ≈ TradFi (equity / metal / commodity / FX / bond). */
  instCategory?: string
  ctValCcy?: string
}

/** OKX: crypto=1; TradFi buckets start at 3 (equity/metal/…). */
function isOkxTradFi(instCategory: string | undefined): boolean {
  const n = Number(instCategory)
  return Number.isFinite(n) && n >= 3
}

function okxUnderlyingLabel(instCategory: string | undefined): string | null {
  switch (instCategory) {
    case '3':
      return 'EQUITY'
    case '4':
      return 'COMMODITY'
    case '5':
      return 'COMMODITY'
    case '6':
      return 'FX'
    case '7':
      return 'BOND'
    default:
      return null
  }
}

/** TradFi swaps often omit baseCcy/quoteCcy — fall back to uly / instFamily / instId. */
function parseOkxPair(inst: OkxInstrument): { base: string; quote: string } {
  const fromPair = (raw: string | undefined): { base: string; quote: string } | null => {
    if (!raw) return null
    const parts = raw.split('-').filter(Boolean)
    if (parts.length < 2) return null
    return { base: parts[0], quote: parts[1] }
  }
  return (
    fromPair(inst.uly) ||
    fromPair(inst.instFamily) ||
    fromPair(inst.instId) || { base: inst.ctValCcy || '', quote: inst.settleCcy || '' }
  )
}

type OkxTicker = {
  instId: string
  last?: string
  open24h?: string
  volCcy24h?: string
  vol24h?: string
}

type OkxResp<T> = { code: string; msg: string; data: T }

function num(v: string | undefined): number | null {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function swapQuoteVolume(t: OkxTicker | undefined, last: number | null): number | null {
  if (!t || last == null || last <= 0) return null
  const baseQty = num(t.volCcy24h)
  if (baseQty == null) return null
  return baseQty * last
}

function pctChange(last: number | null, open24h: number | null): number | null {
  if (last == null || open24h == null || open24h === 0) return null
  return ((last - open24h) / open24h) * 100
}

async function fetchOkx<T>(path: string): Promise<T> {
  const res = await fetch(`${OKX_REST}${path}`)
  if (!res.ok) throw new Error(`OKX ${path} → HTTP ${res.status}`)
  const body = (await res.json()) as OkxResp<T>
  if (body.code !== '0') {
    throw new Error(`OKX ${path} → ${body.code} ${body.msg || ''}`.trim())
  }
  return body.data
}

function mapSpot(inst: OkxInstrument, t: OkxTicker | undefined): MarketSymbolRow {
  const last = t ? num(t.last) : null
  const open = t ? num(t.open24h) : null
  const parsed = parseOkxPair(inst)
  const isTradFi = isOkxTradFi(inst.instCategory)
  return {
    exchange: 'okx',
    product: 'spot',
    symbol: inst.instId,
    baseAsset: inst.baseCcy || parsed.base,
    quoteAsset: inst.quoteCcy || parsed.quote,
    status: inst.state || 'live',
    contractType: null,
    isTradFi,
    underlyingType: isTradFi ? okxUnderlyingLabel(inst.instCategory) : null,
    lastPrice: last,
    priceChangePercent: pctChange(last, open),
    quoteVolume: t ? num(t.volCcy24h) : null
  }
}

function mapSwap(inst: OkxInstrument, t: OkxTicker | undefined): MarketSymbolRow | null {
  const ct = (inst.ctType || '').toLowerCase()
  let product: ProductKind
  if (ct === 'linear') product = 'usdm'
  else if (ct === 'inverse') product = 'coinm'
  else return null

  const parsed = parseOkxPair(inst)
  // Quote for filters: linear → quoteCcy/settle/uly; inverse → USD
  const quoteAsset =
    product === 'usdm'
      ? inst.quoteCcy || inst.settleCcy || parsed.quote || 'USDT'
      : inst.quoteCcy || parsed.quote || 'USD'

  const last = t ? num(t.last) : null
  const open = t ? num(t.open24h) : null
  const isTradFi = isOkxTradFi(inst.instCategory)
  return {
    exchange: 'okx',
    product,
    symbol: inst.instId,
    baseAsset: inst.baseCcy || parsed.base || inst.ctValCcy || '',
    quoteAsset,
    status: inst.state || 'live',
    contractType: ct || null,
    isTradFi,
    underlyingType: isTradFi ? okxUnderlyingLabel(inst.instCategory) : null,
    lastPrice: last,
    priceChangePercent: pctChange(last, open),
    // SWAP 的 volCcy24h 是基础币数量，不是计价币成交额。用最新价换算成名义成交额。
    quoteVolume: swapQuoteVolume(t, last)
  }
}

export async function fetchOkxUniverse(): Promise<MarketSymbolRow[]> {
  const [spotInst, swapInst, spotTick, swapTick] = await Promise.all([
    fetchOkx<OkxInstrument[]>('/api/v5/public/instruments?instType=SPOT'),
    fetchOkx<OkxInstrument[]>('/api/v5/public/instruments?instType=SWAP'),
    fetchOkx<OkxTicker[]>('/api/v5/market/tickers?instType=SPOT'),
    fetchOkx<OkxTicker[]>('/api/v5/market/tickers?instType=SWAP')
  ])

  const spotMap = new Map<string, OkxTicker>()
  for (const t of spotTick ?? []) if (t?.instId) spotMap.set(t.instId, t)
  const swapMap = new Map<string, OkxTicker>()
  for (const t of swapTick ?? []) if (t?.instId) swapMap.set(t.instId, t)

  const rows: MarketSymbolRow[] = []
  for (const inst of spotInst ?? []) {
    if (!inst?.instId || inst.state !== 'live') continue
    rows.push(mapSpot(inst, spotMap.get(inst.instId)))
  }
  for (const inst of swapInst ?? []) {
    if (!inst?.instId || inst.state !== 'live') continue
    const row = mapSwap(inst, swapMap.get(inst.instId))
    if (row) rows.push(row)
  }
  return rows
}

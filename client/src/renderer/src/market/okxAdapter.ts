/**
 * Minimal OKX v5 DataAdapter (public REST candles + public WS candle channel).
 * TradeCanvas does not ship an OkxAdapter; this fills the gap for screener → chart.
 */
import {
  WebSocketAdapter,
  type TimeFrame,
  type OHLCBar,
  type WsParseResult,
  type DataAdapterConfig
} from '@tradecanvas/chart'
import { OKX_REST, OKX_WS } from './types'

const BAR_MAP: Record<string, string> = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1H',
  '2h': '2H',
  '4h': '4H',
  '6h': '6H',
  '12h': '12H',
  '1d': '1D',
  '1w': '1W',
  '1M': '1M'
}

function okxBar(tf: TimeFrame): string {
  return BAR_MAP[tf] ?? '1H'
}

function parseCandleRow(row: unknown): OHLCBar | null {
  if (!Array.isArray(row) || row.length < 5) return null
  const time = Number(row[0])
  const open = Number(row[1])
  const high = Number(row[2])
  const low = Number(row[3])
  const close = Number(row[4])
  const volume = row[5] != null ? Number(row[5]) : 0
  if (![time, open, high, low, close].every((n) => Number.isFinite(n))) return null
  return { time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 }
}

async function fetchOkxCandles(
  instId: string,
  timeframe: TimeFrame,
  limit: number,
  beforeMs?: number
): Promise<OHLCBar[]> {
  const bar = okxBar(timeframe)
  const capped = Math.min(Math.max(limit, 1), 300)
  const params = new URLSearchParams({
    instId,
    bar,
    limit: String(capped)
  })
  // OKX: `after` = older than this ts (pagination toward history)
  if (beforeMs != null && Number.isFinite(beforeMs)) {
    params.set('after', String(beforeMs))
  }
  const path =
    beforeMs != null
      ? `/api/v5/market/history-candles?${params}`
      : `/api/v5/market/candles?${params}`
  const res = await fetch(`${OKX_REST}${path}`)
  if (!res.ok) throw new Error(`OKX candles HTTP ${res.status}`)
  const body = (await res.json()) as { code: string; msg: string; data: unknown[] }
  if (body.code !== '0') throw new Error(`OKX candles ${body.code} ${body.msg || ''}`.trim())
  const bars: OHLCBar[] = []
  for (const row of body.data ?? []) {
    const b = parseCandleRow(row)
    if (b) bars.push(b)
  }
  // OKX returns newest-first
  bars.sort((a, b) => a.time - b.time)
  return bars
}

function parseOkxWsMessage(raw: unknown, _config: DataAdapterConfig): WsParseResult | null {
  if (!raw || typeof raw !== 'object') return null
  const msg = raw as { arg?: { channel?: string }; data?: unknown[] }
  const channel = msg.arg?.channel
  if (!channel || !channel.startsWith('candle') || !Array.isArray(msg.data) || !msg.data.length) {
    return null
  }
  const bar = parseCandleRow(msg.data[0])
  if (!bar) return null
  // OKX candle push: confirm flag on index 8 — "0" forming, "1" closed
  const row = msg.data[0]
  const closed = Array.isArray(row) && String(row[8]) === '1'
  return { bar, closed }
}

export function createOkxAdapter(): WebSocketAdapter {
  return new WebSocketAdapter({
    name: 'okx',
    supportedTimeframes: Object.keys(BAR_MAP) as TimeFrame[],
    wsUrl: () => OKX_WS,
    defaultHistoryLimit: 500,
    fetchHistory: (symbol, timeframe, limit) => fetchOkxCandles(symbol, timeframe, limit),
    fetchHistoryBefore: (symbol, timeframe, before, limit) =>
      fetchOkxCandles(symbol, timeframe, limit, before),
    subscribeMessage: (config) => ({
      op: 'subscribe',
      args: [{ channel: `candle${okxBar(config.timeframe)}`, instId: config.symbol }]
    }),
    unsubscribeMessage: (config) => ({
      op: 'unsubscribe',
      args: [{ channel: `candle${okxBar(config.timeframe)}`, instId: config.symbol }]
    }),
    parseMessage: parseOkxWsMessage
  })
}

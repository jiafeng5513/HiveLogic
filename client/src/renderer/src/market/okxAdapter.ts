/**
 * Minimal OKX v5 DataAdapter (public REST candles + public WS candle channel).
 * TradeCanvas does not ship an OkxAdapter; this fills the gap for screener → chart.
 */
import {
  WebSocketAdapter,
  type TimeFrame,
  type WsParseResult,
  type DataAdapterConfig
} from '@tradecanvas/chart'
import { BAR_MAP, fetchOkxCandles, okxBar, parseCandleRow } from '../../../shared/okxCandles'
import { OKX_WS } from './types'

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

import type { TimeFrame, OHLCBar } from '@tradecanvas/chart'
export const OKX_REST = 'https://www.okx.com'

export const BAR_MAP: Record<string, string> = {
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

export function okxBar(tf: TimeFrame): string {
  return BAR_MAP[tf] ?? '1H'
}

export function parseCandleRow(row: unknown): OHLCBar | null {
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

export async function fetchOkxCandles(
  instId: string,
  timeframe: TimeFrame,
  limit: number,
  beforeMs?: number,
  confirmedOnly = false,
  signal?: AbortSignal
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
  const timeout = AbortSignal.timeout(12000)
  const res = await fetch(`${OKX_REST}${path}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  if (!res.ok) throw new Error(`OKX candles HTTP ${res.status}`)
  const body = (await res.json()) as { code: string; msg: string; data: unknown[] }
  if (body.code !== '0') throw new Error(`OKX candles ${body.code} ${body.msg || ''}`.trim())
  const bars: OHLCBar[] = []
  for (const row of body.data ?? []) {
    if (confirmedOnly && (!Array.isArray(row) || String(row[8]) !== '1' ||
      row.slice(0, 6).some(v => v == null || String(v).trim() === '') ||
      !Number.isFinite(Number(row[5])))) continue
    const b = parseCandleRow(row)
    if (b) bars.push(b)
  }
  // OKX returns newest-first
  bars.sort((a, b) => a.time - b.time)
  return bars
}

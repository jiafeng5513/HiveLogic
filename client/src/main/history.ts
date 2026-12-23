import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import type { StudyRequest, PythonOhlcBar } from '../shared/ipc'
import { fetchOkxCandles } from '../shared/okxCandles'

const source = 'OKX /api/v5/market/history-candles'
type FetchPage = (symbol: string, tf: '15m' | '1h', count: number, end: number, signal?: AbortSignal) => Promise<PythonOhlcBar[]>

const fetchPage: FetchPage = async (symbol, tf, count, end, signal) => {
  for (let attempt = 0; ; attempt++) {
    await delay(200 * 2 ** attempt, undefined, { signal })
    try {
      return await fetchOkxCandles(symbol, tf, count, end, true, signal)
    } catch (error) {
      signal?.throwIfAborted()
      if (attempt >= 3 || !/429|50011|HTTP 5\d\d/.test(String(error))) throw error
    }
  }
}

let pending = false
export async function prepareHistory(path: string, request: StudyRequest, fetcher = fetchPage,
  signal?: AbortSignal, progress?: (done: number, total: number) => void) {
  signal?.throwIfAborted()
  const { exchange, product, timeframe, history, warmup: period, asOfMs } = request
  const symbol = request.symbol.toUpperCase()
  if (!history || exchange !== 'okx' || product !== 'spot' || !/^[A-Z0-9]+-[A-Z0-9]+$/.test(symbol)
      || (timeframe !== '1h' && timeframe !== '15m')) throw new Error('本地历史支持 OKX 现货 1h / 15m')
  const { start, end } = history
  const step = timeframe === '1h' ? 3600000 : 900000
  const first = start - period * step
  if (![start, end, period, asOfMs].every(Number.isSafeInteger) || period < 0 || period > 100 ||
      first < 0 || start % step || end % step || end <= start || end > Math.min(Date.now(), asOfMs) ||
      end - start > 1000 * step) throw new Error('请选择 1–1000 根已收盘行情并检查预热范围')
  if (pending) throw new Error('正在补充历史行情，请稍后重试')
  const db = new DatabaseSync(path)
  pending = true
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS candles(
      exchange TEXT, product TEXT, symbol TEXT, timeframe TEXT, time INTEGER,
      open REAL, high REAL, low REAL, close REAL, volume REAL, source TEXT, updated INTEGER,
      PRIMARY KEY(exchange, product, symbol, timeframe, time));
      CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY, payload TEXT, created INTEGER)`)
    const key = [exchange, product, symbol, timeframe]
    const read = db.prepare(`SELECT time,open,high,low,close,volume FROM candles
      WHERE exchange=? AND product=? AND symbol=? AND timeframe=? AND time>=? AND time<? ORDER BY time`)
    const rows = () => read.all(...key, first, end) as PythonOhlcBar[]
    const known = new Set(rows().map(b => b.time))
    const insert = db.prepare('INSERT OR REPLACE INTO candles VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    const total = (end - first) / step
    progress?.(known.size, total)
    let pages = 0
    for (let cursor = end; cursor > first;) {
      if (known.has(cursor - step)) { cursor -= step; continue }
      let count = 1
      while (count < 100 && cursor - count * step > first && !known.has(cursor - (count + 1) * step)) count++
      if (++pages > 64) throw new Error('缺口过多，已保存部分行情，请重新运行续补')
      const page = await fetcher(symbol, timeframe, count, cursor, signal)
      signal?.throwIfAborted()
      db.exec('BEGIN')
      try {
        for (const { time, open, high, low, close, volume } of page) {
          if (time < cursor - count * step || time >= cursor || known.has(time)) continue
          if (![time, open, high, low, close, volume].every(Number.isFinite) || time % step ||
              low <= 0 || low > Math.min(open, close) || high < Math.max(open, close) || volume < 0)
            throw new Error('OKX 返回无效行情，已停止回测')
          insert.run(...key, time, open, high, low, close, volume, source, Date.now())
          known.add(time)
        }
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      progress?.(known.size, total)
      if (!known.has(cursor - step)) {
        throw new Error(`${cursor <= start ? '预热不足' : '历史缺口'} · ${new Date(cursor - step).toISOString()}，已保存可用行情，请重试续补`)
      }
    }
    const bars = rows()
    if (bars.length !== (end - first) / step || bars.some((b, i) => b.time !== first + i * step))
      throw new Error('本地历史不连续，已停止回测')
    const payload = JSON.stringify({ exchange, product, symbol, timeframe, source, first, start, end, period, bars })
    const id = createHash('sha256').update(payload).digest('hex')
    db.prepare('INSERT OR IGNORE INTO snapshots VALUES (?,?,?)').run(id, payload, Date.now())
    return { id, path }
  } finally {
    pending = false
    db.close()
  }
}

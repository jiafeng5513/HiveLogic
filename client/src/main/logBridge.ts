import { BrowserWindow } from 'electron'
import { IPC, type AppLogPayload, type LogLevel, type LogSource } from '../shared/ipc'

/** Push a structured log line to all renderer windows (and keep terminal mirror). */
export function broadcastAppLog(
  source: LogSource,
  message: string,
  level: LogLevel = 'info'
): void {
  const text = message.trimEnd()
  if (!text) return

  const payload: AppLogPayload = { source, level, message: text }
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC.appLogEvent, payload)
    }
  }

  const line = `[${source}] ${text}`
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

/** Split chunked process output into complete lines; returns leftover partial. */
export function feedLineBuffer(
  buffer: string,
  chunk: string,
  onLine: (line: string) => void
): string {
  const merged = buffer + String(chunk)
  const parts = merged.split(/\r?\n/)
  const rest = parts.pop() ?? ''
  for (const part of parts) {
    const line = part.trimEnd()
    if (line) onLine(line)
  }
  return rest
}

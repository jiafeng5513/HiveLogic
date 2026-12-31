import { lstatSync, readFileSync } from 'node:fs'
import type { Socket } from 'node:net'
import { z } from 'zod'

export const limit = 256 * 1024
export function directory(profile: string) {
  if (!z.uuid().safeParse(profile).success) throw Error('Invalid profile')
  return '/tmp/hl-' + profile
}

export function readTicket(profile: string) {
  const dir = directory(profile)
  const file = dir + '/ticket'
  for (const path of [dir, file]) {
    const stat = lstatSync(path)
    if (stat.uid !== process.getuid?.() || (stat.mode & 0o077) ||
        !(path === dir ? stat.isDirectory() : stat.isFile())) throw Error('Unsafe profile')
  }
  const ticket = z.strictObject({ token: z.uuid(), expires: z.int() }).parse(JSON.parse(readFileSync(file, 'utf8')))
  if (ticket.expires <= Date.now()) throw Error('Expired profile')
  return ticket.token
}

// Bound incomplete frames as well as complete messages.
export function receive(socket: Socket, max: number, handle: (frame: unknown) => void) {
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', chunk => {
    buffer += chunk
    try {
      let end
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end)
        if (Buffer.byteLength(line) > max) throw Error()
        buffer = buffer.slice(end + 1)
        handle(JSON.parse(line))
      }
      if (Buffer.byteLength(buffer) > max) socket.destroy()
    } catch { socket.destroy() }
  })
}

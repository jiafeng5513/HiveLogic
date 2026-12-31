import type { WebContents, IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import type { Reply } from '../../shared/application/bridge'
import type { Result, Tool } from '../../shared/application/contract'
import { readSource } from './readSource'
import { pair } from './pair'

export function installBridge(owner: WebContents, activeRoot: (root: string) => boolean) {
  let current: ReturnType<typeof pair> | undefined
  let pending: { id: string; resolve(result: Result<Tool>): void; reject(): void } | undefined
  // A navigation must not grant a different document a pairing channel.
  let documentUrl: string | undefined
  owner.once('did-finish-load', () => { documentUrl = owner.getURL().split('#')[0] })
  const valid = (e: IpcMainEvent | IpcMainInvokeEvent) =>
    !owner.isDestroyed() && e.sender === owner && e.senderFrame === owner.mainFrame &&
    documentUrl === owner.getURL().split('#')[0]
  const revoke = () => current?.close()
  owner.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument) revoke()
  })
  owner.on('render-process-gone', revoke)
  owner.once('destroyed', revoke)
  owner.ipc.on('hl:reply', (e, reply: Reply) => {
    if (!valid(e) || !current || current.profile !== reply?.profile || pending?.id !== reply.id) return
    pending?.resolve(reply.result)
    pending = undefined
  })
  owner.ipc.handle('hl:source', (e, profile, root, path) => {
    if (!valid(e) || !current || current.profile !== profile) return null
    try { return activeRoot(root) ? readSource(root, path) : null } catch { return null }
  })
  owner.ipc.handle('hl:control', (e, action, profile) => {
    if (!valid(e)) return false
    if (action === 'pair' && !current) {
      try {
        current = pair(request => new Promise((resolve, reject) => {
          pending = { id: request.id, resolve, reject }
          owner.send('hl:request', request)
        }), state => {
          if (!state) {
            current = undefined
            pending?.reject()
            pending = undefined
          }
          if (!owner.isDestroyed()) owner.send('hl:state', state)
        })
        return true
      } catch { return false }
    }
    if (!current || current.profile !== profile) return false
    if (action === 'grant') return current.grant()
    if (action === 'open' || action === 'annotate' || action === 'indicators') return current.grant(action)
    if (action === 'reports' || action === 'disk' || action === 'draft' || action === 'diagnostics') return current.grant(action)
    if (action !== 'revoke') return false
    revoke()
    return true
  })
}

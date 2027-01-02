import type { WebContents, IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import type { Reply, Request } from '../../shared/application/bridge'
import type { Result, Tool } from '../../shared/application/contract'
import { readSource } from './readSource'
import { resolveSdkPackageRoot, resolveSelectedPython } from '../pythonEnv'
import { Lab } from './lab'
import { pair } from './pair'

export function installBridge(owner: WebContents, activeRoot: (root: string) => boolean) {
  let current: ReturnType<typeof pair> | undefined
  let lab: Lab | undefined
  let ticket: Request | undefined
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
  // Accept exactly one handoff for the request already validated by pair().
  // The renderer may supply chart evidence, never a different operation.
  owner.ipc.handle('hl:lab', (e, id, profile, root, path, version, page) => {
    const request = ticket
    if (!valid(e) || !request || request.id !== id || pending?.id !== id ||
        current?.profile !== profile || request.profile !== profile || !activeRoot(root))
      throw Error('Expired request')
    ticket = undefined
    lab ??= new Lab(() => resolveSelectedPython(resolveSdkPackageRoot()))
    return lab.handle(request,root,path,version,page)
  })
  owner.ipc.handle('hl:control', (e, action, profile) => {
    if (!valid(e)) return false
    if (action === 'pair' && !current) {
      try {
        current = pair(request => new Promise((resolve, reject) => {
          ticket = request
          pending = { id: request.id, resolve, reject }
          owner.send('hl:request', request)
        }), state => {
          if (!state) {
            ticket = undefined
            current = undefined
            const owned = lab
            lab = undefined
            try { owned?.close() } catch { console.warn('Could not clean up temporary MCP copies') }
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
    if (action === 'write' || action === 'execute' || action === 'reports' || action === 'disk' || action === 'draft' || action === 'diagnostics') return current.grant(action)
    if (action !== 'revoke') return false
    revoke()
    return true
  })
}

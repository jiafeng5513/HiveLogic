import { app, safeStorage, type WebContents } from 'electron'
import { join } from 'node:path'
import { ModelStore } from './settings'
import type { State } from '../../shared/agent/providers'

export function installModels(owner: WebContents, expected: string) {
  let store: ModelStore | undefined
  const close = () => { store?.close(); store = undefined }
  owner.on('did-start-navigation', e => { if (e.isMainFrame && !e.isSameDocument) close() })
  owner.on('render-process-gone',close)
  owner.once('destroyed', close)
  owner.ipc.handle('hl:models', async (e,request): Promise<State> => {
    const empty = { secure:false,connections:[],defaults:{} }
    if (owner.isDestroyed() || e.sender !== owner || !e.senderFrame || e.senderFrame !== owner.mainFrame ||
        e.senderFrame.url.split('#')[0] !== new URL(expected).href.split('#')[0]) return {...empty,error:'denied'}
    try {
      store ??= new ModelStore(join(app.getPath('userData'),'model-connections.json'), {
        available: () => ['darwin','win32'].includes(process.platform) && safeStorage.isEncryptionAvailable(),
        seal: key => safeStorage.encryptString(key).toString('base64'),
        open: value => safeStorage.decryptString(Buffer.from(value,'base64'))
      })
      return await store.handle(request)
    } catch { return {...empty,error:'storage'} }
  })
}

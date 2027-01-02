import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { action, connection, role, services, supportsRole, type Action, type State, type Role, type Connection } from '../../shared/agent/providers'
import { ChatAdapter, Fault } from './adapter'

const saved = z.strictObject({
  version: z.literal(1),
  rows: z.array(connection.extend({ encrypted: z.string().min(1) })),
  defaults: z.partialRecord(role,z.uuid())
})
type Row = Connection & { encrypted?: string; memory?: string }
export interface Vault {
  available(): boolean
  seal(text: string): string
  open(cipher: string): string
}

function eligible(row: Row, role: Role) {
  return supportsRole(row.provider,role) && row.enabled && row.check?.authenticated && row.check.answer && (role !== 'tools' || row.check.tools)
}

export class ModelStore {
  private rows: Row[] = []
  private defaults: State['defaults'] = {}
  private pending = new Map<string, AbortController>()

  constructor(private file: string, private vault: Vault, private send: typeof fetch = fetch,
    private timeout = 45000) {
    if (existsSync(file)) {
      const data = saved.parse(JSON.parse(readFileSync(file,'utf8')))
      this.rows = data.rows
      this.defaults = data.defaults
      this.prune()
    }
  }

  private prune() {
    for (const r of role.options) {
      if (!this.rows.some(c => c.id === this.defaults[r] && eligible(c,r))) delete this.defaults[r]
    }
  }

  private commit(change: () => void) {
    const rows = structuredClone(this.rows), defaults = { ...this.defaults }
    const tmp = this.file + '.' + randomUUID()
    try {
      change()
      this.prune()
      const persistent = this.rows.filter(c => c.encrypted)
      const data = saved.parse({version:1, rows:persistent,
        defaults:Object.fromEntries(Object.entries(this.defaults).filter(([,id]) => persistent.some(c => c.id === id)))})
      writeFileSync(tmp, JSON.stringify(data), { mode:0o600, flag:'wx' })
      renameSync(tmp,this.file)
    } catch (err) {
      this.rows = rows
      this.defaults = defaults
      rmSync(tmp, {force:true})
      throw err
    }
  }

  private credentials(key: string, id: string, provider: Connection['provider']) {
    if (!this.vault.available()) return {memory:key}
    // Keep authentication bound to its original service even if metadata is edited.
    const envelope = {id, provider, origin:services[provider].url, key}
    return {encrypted:this.vault.seal(JSON.stringify(envelope))}
  }

  private unlock(row: Row): string {
    if (row.memory) return row.memory
    if (!row.encrypted || !this.vault.available()) throw new Fault('storage')
    const value = JSON.parse(this.vault.open(row.encrypted))
    if (value.id !== row.id || value.provider !== row.provider ||
        value.origin !== services[row.provider].url || typeof value.key !== 'string' || !value.key)
      throw new Fault('storage')
    return value.key
  }

  private async probe(row: Row, mode: 'discover'|'answer'|'tools') {
    if (this.pending.has(row.id)) throw new Fault('busy')
    if (!row.enabled || (!row.model && mode !== 'discover')) throw new Fault('missing')
    const key = this.unlock(row)
    const ctl = new AbortController()
    this.pending.set(row.id, ctl)
    const timer = setTimeout(() => ctl.abort('timeout'),this.timeout)
    const check = { at:Date.now(), models:row.check?.models ?? [], authenticated:!!row.check?.authenticated,
      answer:!!row.check?.answer, tools:!!row.check?.tools }
    let error: Fault | undefined
    try {
      const api = new ChatAdapter(row,key,ctl.signal,this.send)
      if (mode === 'discover') check.models = await api.discover()
      else {
        await api.probe(mode === 'tools')
        check.answer = true
        if (mode === 'tools') check.tools = true
      }
      check.authenticated = true
    } catch (e) {
      error = e instanceof Fault ? e : new Fault('network')
      if (error.code === 'auth') {
        check.authenticated = false
        check.models = []
        check.answer = check.tools = false
      } else if (mode === 'tools') check.tools = false
      else if (mode === 'answer') check.answer = check.tools = false
    } finally {
      clearTimeout(timer)
      this.pending.delete(row.id)
    }
    if (ctl.signal.aborted) throw new Fault(ctl.signal.reason === 'timeout' ? 'timeout' : 'cancelled')
    this.commit(() => {
      const current = this.rows.find(c => c.id === row.id)
      if (!current || !current.enabled) throw new Fault('missing')
      current.check = check
    })
    if (error) throw error
  }

  private async apply(a: Action) {
    if (a.op === 'list') return
    if (a.op === 'add') {
      const base = services[a.provider].name
      let name = a.name || base
      for (let i=2; this.rows.some(c => c.name === name); i++) {
        if (a.name) throw new Fault('duplicate')
        name = base + ' ' + i
      }
      if (name.includes(a.key) || a.model.includes(a.key)) throw new Fault('invalid')
      const id = randomUUID()
      const creds = this.credentials(a.key,id,a.provider)
      this.commit(() => this.rows.push({ id,provider:a.provider, name,
        model:a.model, enabled:true, ...creds }))
      return
    }
    if (a.op === 'default') {
      if (a.id && !this.rows.some(c => c.id === a.id && eligible(c,a.role))) throw new Fault('unverified')
      this.commit(() => { if (a.id) this.defaults[a.role] = a.id; else delete this.defaults[a.role] })
      return
    }
    const row = this.rows.find(c => c.id === a.id)
    if (!row) throw new Fault('missing')
    if (a.op === 'probe') return this.probe(row,a.mode)
    this.pending.get(row.id)?.abort()
    if (a.op === 'cancel') return
    this.commit(() => {
      if (a.op === 'remove') this.rows = this.rows.filter(c => c !== row)
      if (a.op === 'enable') row.enabled = a.enabled
      if (a.op === 'rotate') {
        const creds = this.credentials(a.key,row.id,row.provider)
        delete row.memory
        delete row.encrypted
        Object.assign(row,creds)
        delete row.check
      }
      if (a.op === 'model' && a.model !== row.model) {
        row.model = a.model
        if (row.check) row.check.answer = row.check.tools = false
      }
    })
  }

  async handle(input: unknown): Promise<State> {
    const result = action.safeParse(input)
    let error: State['error']
    if (!result.success) error = 'invalid'
    else try { await this.apply(result.data) }
    catch (e) { error = e instanceof Fault ? e.code : 'storage' }
    return { secure:this.vault.available(), error, defaults:{...this.defaults},
      connections:this.rows.map(({memory,encrypted,...c}) => ({...structuredClone(c),temporary:!encrypted})) }
  }

  close() {
    this.pending.forEach(c => c.abort())
    this.rows = []
    this.defaults = {}
  }
}

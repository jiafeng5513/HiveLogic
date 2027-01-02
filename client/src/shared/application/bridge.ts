import type { Tool, Input, Result } from './contract'

export type Request = { id: string; profile: string; name: Tool; args: Input<Tool>; deadline: number }
export type Reply = { id: string; profile: string; result: Result<Tool> }
export type PairState = {
  profile: string
  expires: number
  connected: boolean
  locate: boolean
  open: boolean
  annotate: boolean
  indicators: boolean
  reports: boolean
  disk: boolean
  draft: boolean
  diagnostics: boolean
  write: boolean
  execute: boolean
  recent: string[]
}
export interface Bridge {
  lab(id: string, profile: string, root: string, path: string, version: string, page?: import('./contract').Output<'market_bars'>): Promise<LabReply>
  readSource(profile: string, root: string, path: string): Promise<{ text: string; version: string } | null>
  control(action: 'pair' | 'grant' | 'open' | 'annotate' | 'indicators' | 'reports' | 'draft' | 'disk' | 'diagnostics' | 'write' | 'execute' | 'revoke', profile: string): Promise<boolean>
  listen(onState: (state: PairState | null) => void, run: (request: Request) => Result<Tool> | Promise<Result<Tool>>): () => void
}

export type LabReply = { ok: true; data: unknown; series?: (number | null)[] } |
  { ok: false; error: { code: import('./contract').ErrorCode; message: string; retryable: boolean } }

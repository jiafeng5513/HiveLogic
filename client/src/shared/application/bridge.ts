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
  recent: string[]
}
export interface Bridge {
  readSource(profile: string, root: string, path: string): Promise<{ text: string; version: string } | null>
  control(action: 'pair' | 'grant' | 'open' | 'annotate' | 'indicators' | 'reports' | 'draft' | 'disk' | 'diagnostics' | 'revoke', profile: string): Promise<boolean>
  listen(onState: (state: PairState | null) => void, run: (request: Request) => Result<Tool> | Promise<Result<Tool>>): () => void
}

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
  recent: string[]
}
export interface Bridge {
  control(action: 'pair' | 'grant' | 'open' | 'annotate' | 'indicators' | 'revoke', profile: string): Promise<boolean>
  listen(onState: (state: PairState | null) => void, run: (request: Request) => Result<Tool>): () => void
}

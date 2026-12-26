import type { CompletionItem, CompletionList, Hover, Position, SignatureHelp } from 'vscode-languageserver-types'

export type LanguageOperation =
  | { kind: 'sync'; path: string; text: string | null }
  | { kind: 'disk'; path: string }
  | { kind: 'retry' }
  | { kind: 'completion' | 'signatureHelp' | 'hover'; path: string; position: Position }
  | { kind: 'resolve'; path: string; item: CompletionItem }

export type LanguageResult = CompletionList | CompletionItem[] | CompletionItem | Hover | SignatureHelp | null
export type LanguageStatus = { root: string; state: 'idle' | 'starting' | 'ready' | 'error'; message?: string }

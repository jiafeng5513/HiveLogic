import type { CompletionItem, CompletionList, Hover, Position, SignatureHelp } from 'vscode-languageserver-types'

export const checkLevels = { off: '关闭类型检查', basic: '基础', standard: '标准', strict: '严格' }
export type CheckLevel = keyof typeof checkLevels
export type Problem = {
  path: string
  line: number
  column: number
  endLine: number
  endColumn: number
  severity: number
  message: string
  code?: string
}
export type Diagnostics = { root: string; path: string; revision?: number; problems: Problem[] }
export type CodeTarget = { path: string; line: number; column: number; length: number; symbol?: string }
export type NavigationResult = { targets: CodeTarget[] }
export type LanguageOperation =
  | { kind: 'configure'; level: CheckLevel }
  | { kind: 'sync'; path: string; text: string | null; revision?: number }
  | { kind: 'disk'; path: string; created?: boolean }
  | { kind: 'retry' }
  | { kind: 'completion' | 'signatureHelp' | 'hover' | 'definition' | 'references' | 'documentSymbol'; path: string; position: Position }
  | { kind: 'resolve'; path: string; item: CompletionItem }

export type LanguageResult = NavigationResult | CompletionList | CompletionItem[] | CompletionItem | Hover | SignatureHelp | null
export type LanguageStatus = { root: string; state: 'idle' | 'starting' | 'ready' | 'error'; message?: string }

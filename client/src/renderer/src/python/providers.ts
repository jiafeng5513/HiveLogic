import * as monaco from 'monaco-editor'
import type { CompletionItem, Hover, MarkupContent, Position, Range, SignatureHelp, TextEdit } from 'vscode-languageserver-types'
import { watchEffect } from 'vue'
import { byFile } from '../stores/problems'
import { installDiagnostics, invalidateLanguageQueries, paths, languageDocument, languageState } from '../stores/language'

const L = monaco.languages
const position = (p: monaco.Position): Position => ({ line: p.lineNumber - 1, character: p.column - 1 })
const range = (r: Range) => new monaco.Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1)
const edits = (items?: TextEdit[]) => items?.map(edit => ({ range: range(edit.range), text: edit.newText }))
const markdown = (doc?: string | MarkupContent) => typeof doc === 'string' ? doc : doc && { value: doc.value }
const kinds = ['Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface',
  'Module', 'Property', 'Unit', 'Value', 'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference',
  'Folder', 'EnumMember', 'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter'] as const

export function installPythonProviders() {
  window.api.onLanguageStatus(languageState)
  installDiagnostics()
  // A caller's Monaco model version does not change when an import changes on disk.
  window.api.onIndicatorFileChanged(({ path, event }) => {
    if (event !== 'source' && !/\.pyi$/i.test(path)) return
    invalidateLanguageQueries()
    for (const editor of monaco.editor.getEditors()) {
      if (editor.hasTextFocus() && editor.getModel()?.getLanguageId() === 'python')
        editor.trigger('dependency-change', 'hideSuggestWidget', {})
    }
  })
  const severity = [0, monaco.MarkerSeverity.Error, monaco.MarkerSeverity.Warning,
    monaco.MarkerSeverity.Info, monaco.MarkerSeverity.Hint]
  watchEffect(() => {
    for (const [model, path] of paths) {
      if (model.isDisposed()) continue
      const markers = (byFile.get(path) ?? []).map(p => ({
        startLineNumber: p.line, startColumn: p.column, endLineNumber: p.endLine, endColumn: p.endColumn,
        severity: severity[p.severity], source: 'Pyright', message: p.message, code: p.code
      }))
      monaco.editor.setModelMarkers(model, 'pyright', markers)
    }
  })
  const pending = new WeakMap<monaco.languages.CompletionItem, () => Promise<CompletionItem | null>>()
  L.registerCompletionItemProvider('python', {
    triggerCharacters: ['.'],
    async provideCompletionItems(model, pos, _context, token) {
      const doc = languageDocument(model)
      if (!doc) return
      const result = await doc.query({ kind: 'completion', position: position(pos) })
      if (!result || token.isCancellationRequested) return
      const items = Array.isArray(result) ? result : 'items' in result ? result.items : []
      const word = model.getWordUntilPosition(pos)
      const fallback = new monaco.Range(pos.lineNumber, word.startColumn, pos.lineNumber, pos.column)
      return {
        incomplete: 'isIncomplete' in result && result.isIncomplete,
        suggestions: items.map(item => {
          const edit = item.textEdit
          const suggestion: monaco.languages.CompletionItem = {
            label: item.label, detail: item.detail, documentation: markdown(item.documentation),
            kind: L.CompletionItemKind[kinds[(item.kind ?? 1) - 1] ?? 'Text'],
            insertText: edit?.newText ?? item.insertText ?? item.label,
            insertTextRules: item.insertTextFormat === 2 ? L.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
            sortText: item.sortText, filterText: item.filterText,
            range: edit ? range('range' in edit ? edit.range : edit.insert) : fallback,
            additionalTextEdits: edits(item.additionalTextEdits)
          }
          if (item.data) pending.set(suggestion, async () =>
            await doc.query({ kind: 'resolve', item }) as CompletionItem | null)
          return suggestion
        })
      }
    },
    async resolveCompletionItem(item, token) {
      const result = await pending.get(item)?.()
      if (result && !token.isCancellationRequested) {
        item.documentation = markdown(result.documentation) ?? item.documentation
        item.detail = result.detail ?? item.detail
        item.additionalTextEdits = edits(result.additionalTextEdits) ?? item.additionalTextEdits
      }
      return item
    }
  })
  L.registerHoverProvider('python', {
    async provideHover(model, pos, token) {
      const hover = await languageDocument(model)?.query({ kind: 'hover', position: position(pos) }) as Hover | null
      if (!hover || token.isCancellationRequested) return
      const items = Array.isArray(hover.contents) ? hover.contents : [hover.contents]
      return { range: hover.range && range(hover.range), contents: items.map(c => ({ value: typeof c === 'string' ? c : c.value })) }
    }
  })
  L.registerSignatureHelpProvider('python', {
    signatureHelpTriggerCharacters: ['(', ','],
    signatureHelpRetriggerCharacters: [',', ')'],
    async provideSignatureHelp(model, pos, token) {
      const help = await languageDocument(model)?.query({ kind: 'signatureHelp', position: position(pos) }) as SignatureHelp | null
      if (!help?.signatures.length || token.isCancellationRequested) return
      const activeSignature = help.activeSignature ?? 0
      return { dispose() {}, value: {
        activeSignature, activeParameter: help.signatures[activeSignature]?.activeParameter ?? help.activeParameter ?? 0,
        signatures: help.signatures.map(s => ({
          label: s.label, documentation: markdown(s.documentation),
          parameters: (s.parameters ?? []).map(p => ({ label: p.label, documentation: markdown(p.documentation) }))
        }))
      } }
    }
  })
}

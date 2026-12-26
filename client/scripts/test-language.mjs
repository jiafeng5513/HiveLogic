// Exercise the production main-process adapter with a real server but no Electron window.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createServer } from 'vite'

const sdk = resolve('../sdk')
const python = process.env.HIVELOGIC_PYTHON || join(sdk, '.venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')

test('Pyright editor bridge: retry, typed completions, signature, hover and auto-import', {
  skip: !existsSync(python) && 'Set HIVELOGIC_PYTHON or create sdk/.venv',
  timeout: 30000
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'HiveLogic Python-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const vite = await createServer({
    configFile: false, ssr: { noExternal: ['electron'] }, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'language-fixtures', enforce: 'pre',
      resolveId(id) {
        if (id === 'electron' || id === './pythonEnv') return '\0' + id
      },
      load(id) {
        if (id === '\0electron') return 'export const app = {getAppPath: () => process.cwd()}'
        if (id === '\0./pythonEnv') return `
          let first = true
          export const resolveSdkPackageRoot = () => ${JSON.stringify(sdk)}
          export function resolveSelectedPython() {
            if (first) { first = false; return null }
            return ${JSON.stringify(python)}
          }`
      }
    }]
  })
  t.after(() => vite.close())
  const { createLanguageSession } = await vite.ssrLoadModule('/src/main/language.ts')
  let status
  const session = createLanguageSession(root, {
    isDestroyed: () => false, send: (_, event) => { status = event }
  })
  t.after(() => session.stop())
  const path = join(root, 'test.py')
  const sync = text => session.handle({ kind: 'sync', path, text })
  const template = [
    'from hivelogic import IndicatorContext, Group, Float, Inputs, Shape',
    'class Breakout(Inputs): ratio = Float(1.5)',
    'class Params(Inputs): breakout = Group(Breakout)',
    'def calculate(ctx: IndicatorContext[Params]):'
  ].join('\n') + '\n    '
  const query = async (kind, expr, offset = 0) => {
    const text = template + expr
    await sync(text)
    return session.handle({ kind, path, position: { line: 4, character: 4 + expr.length - offset } })
  }
  await sync(template)
  assert.equal(status.state, 'error')
  await session.handle({ kind: 'retry' })
  for (let i = 0; i < 300 && status.state === 'starting'; i++) await sleep(50)
  assert.equal(status.state, 'ready', status.message)
  const labels = async expr => (await query('completion', expr)).items.map(i => i.label)
  assert.ok((await labels('ctx.inputs.breakout.')).includes('ratio'))
  assert.ok(!(await labels('ctx.')).includes('trade'))
  assert.ok((await labels('ctx.plot.')).includes('marker'))
  assert.ok((await labels('Shape.')).includes('LABEL_UP'))
  assert.match((await query('signatureHelp', 'ctx.plot.marker(')).signatures[0].label, /shape: Shape/)
  assert.match((await query('hover', 'ctx.inputs.breakout.ratio', 2)).contents.value, /float/)
  const item = (await query('completion', 'StrategyContex')).items.find(i => i.label === 'StrategyContext')
  assert.ok(item)
  const resolved = await session.handle({ kind: 'resolve', path, item })
  assert.ok(resolved.additionalTextEdits.some(edit => edit.newText.includes('StrategyContext')))
  await sync(null)
  assert.equal(await session.handle({ kind: 'hover', path, position: { line: 0, character: 0 } }), null)
})

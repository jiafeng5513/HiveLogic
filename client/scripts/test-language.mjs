// Exercise the production main-process adapter with a real server but no Electron window.
import test from 'node:test'
import assert from 'node:assert/strict'
import { realpathSync, mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createServer } from 'vite'

const sdk = resolve('../sdk')
const python = process.env.HIVELOGIC_PYTHON || join(sdk, '.venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')

test('Pyright editor bridge: retry, typed completions, signature, hover, auto-import, navigation and workspace diagnostics', {
  skip: !existsSync(python) && 'Set HIVELOGIC_PYTHON or create sdk/.venv',
  timeout: 30000
}, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'HiveLogic Python-')))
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
  const { createLanguageSession } = await vite.ssrLoadModule('/src/main/language.ts')
  let status
  const reports = new Map()
  const caller = join(root, 'caller.py')
  const shared = join(root, 'shared.py')
  writeFileSync(shared, 'def value() -> int: return 5')
  const dependency = join(root, 'restored.py')
  const consumer = join(root, 'consumer.py')
  writeFileSync(dependency, 'def current() -> int: return 1')
  writeFileSync(consumer, 'from restored import current\nnumber: int = current()')
  const baseline = join(root, 'baseline.py')
  writeFileSync(baseline, 'flag: int = "bad"')
  writeFileSync(caller, 'from shared import value\nx: int = value()')
  async function expectReport(file, code, revision, syntax = false) {
    const matches = () => {
      const report = reports.get(file)
      if (!report || report.revision !== revision) return false
      if (syntax) return report.problems.some(p => !p.code && p.line === 2)
      return code ? report.problems.some(p => p.code === code) : !report.problems.length
    }
    for (let i = 0; i < 120 && !matches(); i++) await sleep(40)
    assert.ok(matches(), JSON.stringify([file, code, reports.get(file)]))
  }
  const session = createLanguageSession(root, {
    isDestroyed: () => false, send: (_, event) => {
      if (event.problems) reports.set(event.path, event)
      else status = event
    }
  })
  t.after(async () => {
    session.stop()
    await vite.close()
    rmSync(root, { recursive: true, force: true })
  })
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
  // Wait for the first workspace pass, then edit the open library while caller stays closed.
  await expectReport(baseline, 'reportAssignmentType')
  rmSync(dependency)
  await session.handle({ kind: 'disk', path: dependency })
  await expectReport(consumer, 'reportMissingImports')
  writeFileSync(dependency, 'def current() -> int: return 2')
  await session.handle({ kind: 'disk', path: dependency, created: true })
  await expectReport(consumer)
  assert.equal(reports.get(consumer).problems.length, 0)
  await session.handle({ kind: 'sync', path: shared, text: 'def value() -> int: return 5', revision: 0 })
  await session.handle({ kind: 'sync', path: shared, text: 'def value() -> str: return "bad"', revision: 1 })
  await expectReport(caller, 'reportAssignmentType')
  assert.equal(reports.get(caller).problems[0].line, 2)
  await session.handle({ kind: 'sync', path: shared, text: 'def value() -> int: return 2', revision: 2 })
  await expectReport(caller)
  // Completions in an unchanged caller follow the open dependency, not its disk version.
  const memberLabels = async (service, file) => {
    const text = 'from shared import value\nvalue().'
    await service.handle({ kind: 'sync', path: file, text })
    const reply = await service.handle({ kind: 'completion', path: file, position: { line: 1, character: 8 } })
    return reply.items.map(item => item.label)
  }
  const other = realpathSync(mkdtempSync(join(tmpdir(), 'HiveLogic other-')))
  const otherPath = join(other, 'test.py')
  writeFileSync(join(other, 'shared.py'), 'def value() -> str: return "other"')
  let otherStatus
  const second = createLanguageSession(other, {
    isDestroyed: () => false, send: (_, event) => { if (event.state) otherStatus = event.state }
  })
  t.after(() => {
    second.stop()
    rmSync(other, { recursive: true, force: true })
  })
  const checkMembers = async (service, file, expected, excluded) => {
    const members = await memberLabels(service, file)
    assert.ok(members.includes(expected), expected)
    assert.ok(!members.includes(excluded), excluded)
  }
  await second.handle({ kind: 'sync', path: otherPath, text: '' })
  for (let i = 0; i < 300 && otherStatus === 'starting'; i++) await sleep(50)
  assert.equal(otherStatus, 'ready')
  await checkMembers(session, path, 'bit_length', 'upper')
  await checkMembers(second, otherPath, 'upper', 'bit_length')
  await session.handle({ kind: 'sync', path: shared, revision: 3, text: 'def value() -> list[int]: return []' })
  await checkMembers(session, path, 'append', 'bit_length')
  await checkMembers(second, otherPath, 'upper', 'append')
  const invalid = { kind: 'sync', path, text: 'x: int = "bad"', revision: 23 }
  await session.handle(invalid)
  await expectReport(path, 'reportAssignmentType', 23)
  reports.clear()
  await session.handle({ kind: 'configure', level: 'strict' })
  await session.handle({ ...invalid, text: 'def f(x): return x', revision: 24 })
  await expectReport(path, 'reportUnknownParameterType', 24)
  await session.handle({ kind: 'configure', level: 'basic' })
  reports.clear()
  await expectReport(baseline, 'reportAssignmentType')
  rmSync(dependency)
  await session.handle({ kind: 'disk', path: dependency })
  await expectReport(consumer, 'reportMissingImports')
  writeFileSync(dependency, 'def current() -> int: return 2')
  await session.handle({ kind: 'disk', path: dependency, created: true })
  await expectReport(consumer)
  assert.equal(reports.get(consumer).problems.length, 0)
  assert.ok(!reports.get(path)?.problems.some(p => p.code === 'reportUnknownParameterType'))
  await session.handle({ ...invalid, text: 'from unknown166 import missing\nx = (', revision: 25 })
  await expectReport(path, 'reportMissingImports', 25)
  assert.ok(reports.get(path).problems.some(p => !p.code && p.line === 2))
  await session.handle({ kind: 'configure', level: 'off' })
  reports.clear()
  await session.handle({ ...invalid, text: 'x: int = "bad"\ny = (', revision: 26 })
  await expectReport(path, undefined, 26, true)
  assert.ok(!reports.get(path).problems.some(p => p.code === 'reportAssignmentType'))
  await sync('from shared import value\nvalue()')
  const locate = async (kind, path, line, character) =>
    (await session.handle({ kind, path, position: { line, character } })).targets
  const defs = await locate('definition', path, 1, 2)
  assert.equal(defs[0].path, shared)
  assert.equal(defs[0].column, 5)
  const references = await locate('references', path, 1, 2)
  assert.ok(references.some(r => r.path === caller && r.line === 2))
  assert.ok(references.some(r => r.path === shared && r.line === 1))
  await session.handle({ kind: 'sync', path: shared, revision: 4,
    text: 'from hivelogic.ta import highest\n\ndef value(): return highest' })
  assert.equal((await locate('definition', path, 1, 2))[0].line, 3)
  const symbols = await locate('documentSymbol', shared, 0, 0)
  assert.ok(symbols.some(s => s.symbol === 'value' && s.line === 3))
  const sdkTargets = await locate('definition', shared, 2, 23)
  assert.ok(sdkTargets[0].path.startsWith(join(sdk, 'hivelogic')))
  await sync(null)
  assert.equal(await session.handle({ kind: 'hover', path, position: { line: 0, character: 0 } }), null)
})

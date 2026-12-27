import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build as bundle } from 'esbuild'
import { JSDOM } from 'jsdom'
import { build, normalizePath } from 'vite'
import vue from '@vitejs/plugin-vue'

const python = process.env.PYTHON || process.env.HIVELOGIC_PYTHON || resolve('../sdk/.venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')

test('wizard previews, creates and replays both templates with every optional fragment', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hive-wizard-'))
  const dom = new JSDOM('<div id="app"></div>')
  t.after(() => { dom.window.close(); rmSync(root, { recursive: true, force: true }) })
  const { window } = dom
  const { document } = window
  Object.assign(globalThis, { window, document, Element: window.Element, SVGElement: window.SVGElement })
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
  const bridge = join(root, 'bridge.mjs')
  await bundle({ entryPoints: ['src/main/createScript.ts'], platform: 'node', bundle: true, format: 'esm', outfile: bridge })
  const { createScript } = await import(pathToFileURL(bridge))
  window.root = root
  window.api = { createScript: async (...args) => createScript(...args) }
  const result = await build({
    configFile: false, logLevel: 'error', publicDir: false,
    resolve: { alias: { '@shared': resolve('src/shared') } },
    plugins: [vue(), {
      name: 'wizard-workspace', enforce: 'pre',
      resolveId(id) {
        if (id === 'wizard-test' || normalizePath(id).endsWith('/wizard-test')) return '\0wizard-test'
        if (id.endsWith('/stores/workspace')) return '\0workspace'
      },
      load(id) {
        if (id === '\0workspace') return `
          import { ref } from 'vue'
          export const workspaceStore = {
            workspacePath: ref(window.root), state: { strategies: [], indicators: [] },
            openEditorFile(path) { window.opened = path },
            async refreshWorkspaceLists() { window.refreshed = true }
          }`
        if (id === '\0wizard-test') return `
          import { createApp, nextTick } from 'vue'
          import Wizard from '/src/renderer/src/components/ScriptWizard.vue'
          export { nextTick }
          export const wizard = folder => createApp(Wizard, { folder, onClose: () => window.closedWizard = true })`
      }
    }],
    build: { write: false, lib: { entry: 'wizard-test', formats: ['es'] } }
  })
  const code = [result].flat()[0].output.find(chunk => chunk.isEntry).code
  const { wizard, nextTick } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
  const app = wizard('strategies')
  app.mount('#app')
  const q = selector => document.querySelector(selector)
  const [name, filename] = document.querySelectorAll('input:not([type=checkbox])')
  const controls = [...document.querySelectorAll('input[type=checkbox]')]
  assert.equal(controls.length, 4)
  assert.ok(controls.every(c => !c.checked))
  assert.ok(q('dialog').open)
  const change = async (el, value) => {
    el.value = value
    el.dispatchEvent(new window.Event(el.tagName === 'SELECT' ? 'change' : 'input'))
    await nextTick()
  }
  await change(name, '策略 "测试"')
  await change(filename, '../escape')
  assert.ok(q('button[type=submit]').disabled)
  for (const bad of ['../escape.py', 'a/b', 'a.py.py', '__init__.py', 'NUL', '']) {
    assert.throws(() => createScript(root, 'strategies', bad, 'bad'), /文件名/)
  }
  for (const template of ['change', 'breakout']) {
    await change(q('select'), template)
    for (let mask = 0; mask < 16; mask++) {
      controls.forEach((control, i) => {
        if (control.checked !== Boolean(mask & (1 << i))) control.click()
      })
      const base = template + '_' + mask
      await change(filename, base)
      const preview = q('code').textContent
      assert.match(preview, /def on_bar\(ctx: StrategyContext(?:\[Params\])?\) -> Intent \| None:/)
      for (const [i, fragment] of ['class Params(Inputs)', 'ctx.record.observe(', 'ctx.record.check(', 'reason='].entries())
        assert.equal(preview.includes(fragment), Boolean(mask & (1 << i)))
      const file = createScript(root, 'strategies', base, preview)
      assert.equal(readFileSync(file.path, 'utf8'), preview)
    }
  }
  const submit = async () => {
    q('form').dispatchEvent(new window.Event('submit', { cancelable: true }))
    await new Promise(resolve => setImmediate(resolve))
  }
  const existing = join(root, 'strategies', 'breakout_15.py')
  writeFileSync(existing, q('code').textContent + '# edited\n')
  await submit()
  assert.match(q('[role=alert]').textContent, /已存在/)
  assert.ok(readFileSync(existing, 'utf8').endsWith('# edited\n'))
  assert.equal(window.opened, undefined)
  await change(filename, '我的策略.py')
  const preview = q('code').textContent
  await submit()
  assert.equal(window.opened, join(root, 'strategies', '我的策略.py'))
  assert.equal(readFileSync(window.opened, 'utf8'), preview)
  assert.ok(window.refreshed && window.closedWizard)
  app.unmount()

  assert.throws(() => createScript(root, '../bad', 'oops', 'bad'), /目录/)
  const indicator = wizard('indicators')
  indicator.mount('#app')
  const [title, path] = document.querySelectorAll('input:not([type=checkbox])')
  const options = document.querySelectorAll('input[type=checkbox]')
  assert.equal(options.length, 1)
  await change(title, '指标 "测试"')
  for (const template of ['change', 'breakout']) {
    await change(q('select'), template)
    for (const params of [false, true]) {
      if (options[0].checked !== params) options[0].click()
      const base = template + '_' + Number(params)
      await change(path, base)
      const code = q('code').textContent
      assert.equal(code.includes('ctx.inputs.period'), params)
      assert.ok(code.includes(template === 'change' ? 'ctx.plot.line(' : 'ctx.plot.marker('))
      await submit()
      assert.equal(window.opened, join(root, 'indicators', base + '.py'))
      assert.equal(readFileSync(window.opened, 'utf8'), code)
      await submit()
      assert.match(q('[role=alert]').textContent, /已存在/)
    }
  }
  indicator.unmount()

  execFileSync(python, ['-I', '-B', '-c', `
from pathlib import Path
import sys
from hivelogic.study import study

root = Path(sys.argv[1]).resolve()
hour = 3600000
bars = [dict(time=i*hour, open=c, high=c+1, low=c-1, close=c, volume=100)
        for i,c in enumerate([100, 101, 110, 112, 90, 92, 93])]
from hivelogic.runtime import run_calculate
for file in (root / "indicators").glob("*.py"):
    params = file.stem.endswith("_1")
    result = run_calculate(request_id="test", script_path=str(file), bars=bars,
                           inputs={"period":2} if params else {},
                           context=dict(exchange="okx", product="spot", timeframe="1h",
                                        symbol="BTC-USDT", asOfMs=len(bars)*hour))
    assert result.diagnostics is None, result.diagnostics
    values = next(iter(result.series.values()))
    assert len(values) == len(bars)
    if params:
        assert values[2] == (105.5 if file.stem.startswith("change") else 109.0), values
for file in (root / "strategies").glob("*.py"):
    mask = int(file.stem.split("_")[1]) if "_" in file.stem else 15
    report = study(root, dict(strategy=file.name, bars=bars, inputs={"period":2} if mask&1 else {},
                        exchange="okx", product="spot", timeframe="1h", symbol="BTC-USDT", asOfMs=len(bars)*hour))
    assert [f["side"] for f in report["fills"]][:2] == ["buy","sell"], file
    assert bool(report["observationNames"]) == bool(mask&2), file
    assert bool(report["checkNames"]) == bool(mask&4), file
    assert all(bool(f["reason"]) == bool(mask&8) for f in report["fills"]), file
`, root])
  if (process.platform !== 'win32') {
    const linked = mkdtempSync(join(root, 'linked-'))
    symlinkSync(root, join(linked, 'strategies'))
    assert.throws(() => createScript(linked, 'strategies', 'escape', 'bad'), /符号链接/)
  }
})

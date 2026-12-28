// Run the real Vue component in a separate Electron session with networking blocked.
const { join, resolve } = require('node:path')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
if (!process.versions.electron) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-course-check-'))
  try {
    const child = require('node:child_process').spawnSync(require('electron'), [__filename, dir], {
      stdio: 'inherit', timeout: 45000
    })
    process.exitCode = child.status ?? 1
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 4 }) }
  return
}
const { app, BrowserWindow } = require('electron')
const root = process.argv[2]
app.setPath('userData', root)
app.on('window-all-closed', () => {})
app.commandLine.appendSwitch('enable-precise-memory-info')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')
setTimeout(() => { console.error('Course probe timed out'); app.exit(1) }, 30000).unref()
app.whenReady().then(async () => {
  const { build } = await import('vite')
  const { default: vue } = await import('@vitejs/plugin-vue')
  const output = await build({
    configFile: false, define: { 'process.env.NODE_ENV': '"production"' }, publicDir: false, logLevel: 'error', plugins: [vue()],
    build: { write: false, minify: false, lib: {
      entry: resolve('scripts/course-probe.js'), formats: ['iife'], name: 'LessonProbe'
    } }
  })
  const assets = [output].flat()[0].output
  writeFileSync(join(root, 'probe.js'), assets.find(a => a.isEntry).code)
  writeFileSync(join(root, 'probe.css'), assets.find(a => a.fileName.endsWith('.css')).source)
  writeFileSync(join(root, 'index.html'), '<meta charset="utf-8"><link rel="stylesheet" href="probe.css"><div id="root"></div><script src="probe.js"></script>')
  const win = new BrowserWindow({ width: 840, height: 720, show: false,
    webPreferences: { backgroundThrottling: false, partition: 'lesson-probe' } })
  const requests = []
  win.webContents.session.webRequest.onBeforeRequest((details, done) => {
    const remote = /^(https?|wss?):/.test(details.url)
    if (remote) requests.push(details.url)
    done({ cancel: remote })
  })
  win.webContents.on('console-message', ({ level, message }) => {
    if (level > 1) console.log(message)
  })
  try {
    await win.loadFile(join(root, 'index.html'))
    const debug = win.webContents.debugger
    debug.attach('1.3')
    await debug.sendCommand('Performance.enable')
    const listeners = async () => (await debug.sendCommand('Performance.getMetrics')).metrics
      .find(m => m.name === 'JSEventListeners').value
    const before = await listeners()
    const result = await win.webContents.executeJavaScript('window.probe?.() ?? null')
    assert.ok(result, 'Probe failed to initialize')
    await debug.sendCommand('HeapProfiler.collectGarbage')
    result.listeners = [before, await listeners()]
    console.log(JSON.stringify({ ...result, requests }))
    assert.equal(result.full, true)
    assert.deepEqual(requests, [])
    assert.deepEqual(result.live, [1, 2, 12, 0])
    assert.equal(result.independent, true)
    assert.equal(result.reset, true)
    assert.equal(result.canvas, 0)
    assert.equal(result.readable, true)
  } finally { win.destroy() }
}).then(() => app.exit(0), e => { console.error(e); app.exit(1) })

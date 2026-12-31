// Run the real Vue component in a separate Electron session with networking blocked.
const { join, resolve } = require('node:path')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
if (!process.versions.electron) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-course-check-'))
  try {
    require('esbuild').buildSync({
      entryPoints: ['src/main/courses.ts'], bundle: true, platform: 'node',
      outfile: join(dir, 'books.cjs')
    })
    const child = require('node:child_process').spawnSync(require('electron'), [__filename, dir], {
      stdio: 'inherit', timeout: 45000
    })
    process.exitCode = child.status ?? 1
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 4 }) }
  return
}
const { app, BrowserWindow, ipcMain } = require('electron')
const root = process.argv[2]
app.setPath('userData', root)
if (process.env.HIVE_COURSE_DPR) app.commandLine.appendSwitch('force-device-scale-factor', process.env.HIVE_COURSE_DPR)
app.on('window-all-closed', () => {})
app.commandLine.appendSwitch('enable-precise-memory-info')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')
setTimeout(() => { console.error('Course probe timed out'); app.exit(1) }, 40000).unref()
app.whenReady().then(async () => {
  const { build } = await import('vite')
  const { default: vue } = await import('@vitejs/plugin-vue')
  const output = await build({
    configFile: false, define: { 'process.env.NODE_ENV': '"production"' }, publicDir: false, logLevel: 'error', plugins: [vue(), {
      name: 'isolated-tabs',
      resolveId(id) { if (id === '../stores/tabs') return '\0tabs' },
      load(id) { if (id === '\0tabs') return 'export const tabsStore = { state: { tabs: [], workspacePath: "test" } }' }
    }],
    build: { write: false, minify: false, lib: {
      entry: resolve('scripts/course-probe.js'), formats: ['iife'], name: 'LessonProbe'
    } }
  })
  const assets = [output].flat()[0].output
  writeFileSync(join(root, 'probe.js'), assets.find(a => a.isEntry).code)
  writeFileSync(join(root, 'probe.css'), assets.find(a => a.fileName.endsWith('.css')).source)
  writeFileSync(join(root, 'index.html'), '<meta charset="utf-8"><link rel="stylesheet" href="probe.css"><div id="root"></div><script src="probe.js"></script>')
  const books = require(join(root, 'books.cjs'))
  const templates = resolve('../courses'), local = join(root, 'courses')
  const id = 'candlestick-basics'
  let pending = Promise.resolve()
  ipcMain.handle('books', async (_, op) => {
    if (op.action === 'save' || op.action === 'reset') {
      pending = pending.then(() => books.saveProgress(local, id, op.progress))
      await pending
      return { saved: true }
    }
    await pending
    if (op.action === 'read') return books.readLesson(local, id, op.chapter)
    if (op.action === 'preview') return books.readCourseDirectory(join(templates, id))
    if (op.action === 'add') await books.addCourse(templates, local, id)
    return books.catalogue(templates, local)
  })
  const preload = join(root, 'preload.cjs')
  writeFileSync(preload, `const {contextBridge,ipcRenderer}=require('electron')
    contextBridge.exposeInMainWorld('api',{snapshot:()=>ipcRenderer.invoke('snapshot'),mouse:event=>ipcRenderer.invoke('mouse',event),key:event=>ipcRenderer.invoke('key',event),courses:(_,op)=>ipcRenderer.invoke('books',op)})`)
  const win = new BrowserWindow({ width: 840, height: 720, show: false,
    webPreferences: { preload, offscreen: true, backgroundThrottling: false, partition: 'lesson-probe' } })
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
    const requestedDpr = Number(process.env.HIVE_COURSE_DPR)
    if (process.env.HIVE_COURSE_DPR) {
      assert.ok(Number.isFinite(requestedDpr) && requestedDpr > 0, 'Invalid HIVE_COURSE_DPR')
      // macOS can keep the native Retina scale despite force-device-scale-factor.
      if (await win.webContents.executeJavaScript('devicePixelRatio') !== requestedDpr) {
        console.log('Emulating course DPR', requestedDpr)
        await debug.sendCommand('Emulation.setDeviceMetricsOverride', {
          width: 0, height: 0, mobile: false, deviceScaleFactor: requestedDpr
        })
      }
    }
    ipcMain.handle('snapshot', async () => {
      if (process.env.HIVE_COURSE_SNAPSHOT === '1') {
        require('node:fs').mkdirSync(resolve('release'), { recursive: true })
        const image = await win.webContents.capturePage({ x: 0, y: 0, width: 406, height: 650 })
        writeFileSync(resolve('release/lesson-check.png'), image.toPNG())
      }
    })
    ipcMain.handle('mouse', async (_, event) => {
      await debug.sendCommand('Input.dispatchMouseEvent', event)
    })
    ipcMain.handle('key', async (_, event) => {
      for (const type of ['keyDown', 'keyUp']) await debug.sendCommand('Input.dispatchKeyEvent', { ...event, type })
    })
    await debug.sendCommand('Performance.enable')
    const listeners = async () => (await debug.sendCommand('Performance.getMetrics')).metrics
      .find(m => m.name === 'JSEventListeners').value
    const heap = () => win.webContents.executeJavaScript('+(performance.memory.usedJSHeapSize / 1048576).toFixed(2)')
    await debug.sendCommand('HeapProfiler.collectGarbage')
    const baseline = await heap()
    const before = await listeners()
    const result = await win.webContents.executeJavaScript('window.probe()')
    assert.ok(result, 'Probe failed to initialize')
    await win.webContents.executeJavaScript('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))')
    // Wait for input debounce timers to settle before checking detached listeners.
    await new Promise(resolve => setTimeout(resolve, 1200))
    await debug.sendCommand('HeapProfiler.collectGarbage')
    result.gcHeapMiB = [baseline, await heap()]
    result.listeners = [before, await listeners()]
    console.log(JSON.stringify({ ...result, requests }))
    if (requestedDpr) assert.equal(result.practice.devicePixelRatio, requestedDpr)
    assert.equal(result.reader, true)
    assert.equal(result.full, true)
    assert.deepEqual(requests, [])
    assert.deepEqual(result.live, [1, 2, 12, 0])
    assert.equal(result.independent, true)
    assert.equal(result.reset, true)
    assert.equal(result.canvas, 0)
    assert.ok(result.listeners[1] <= result.listeners[0])
    assert.equal(result.readable, true)
  } finally { win.destroy() }
}).then(() => app.exit(0), e => { console.error(e); app.exit(1) })

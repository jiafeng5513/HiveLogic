import { pathToFileURL } from 'node:url'
import { installModels } from './agent'
import { installBridge } from './application'
import { addCourse, catalogue, extractExample, saveProgress, readCourseDirectory, readLesson, removeCourse, idOf } from './courses'
import type { CourseRequest } from '../shared/courses'
import { exerciseSummary, exerciseRequest, previewReveal, startExercise } from './exercises'
import { createLanguageSession } from './language'
import { applyFileAction, listPyFilesInDir } from './workspaceFiles'
import { createScript } from './createScript'
import { prepareHistory } from './history'
import { StudyJobs } from './study'
import type { StudyRequest, StudyTable } from '../shared/ipc'
import { app, shell, BrowserWindow, ipcMain, dialog, nativeImage, screen } from 'electron'
import { join, basename, resolve, dirname } from 'path'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  lstatSync,
  statSync,
  cpSync,
  watch,
  type FSWatcher
} from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import {
  IPC,
  type IndicatorFile,
  type PythonCalculateRequest,
  type PythonReadMetaRequest,
  type StrategyFile,
  type WindowChrome,
  type WorkspaceResult,
  type WorkspaceTreeNode
} from '../shared/ipc'
import {
  listSeedEntries,
  resolveDefaultWorkspacePath,
  resolveWorkspaceTemplatePath
} from './workspacePaths'
import { broadcastAppLog } from './logBridge'
import {
  addPythonInterpreter,
  browseDirectory,
  browsePythonExecutable,
  createPythonEnv,
  createSdkVenv,
  getStatus as getPythonStatus,
  installHiveLogicSdk,
  uninstallHiveLogicSdk,
  discoverExistingPython,
  listPythonVersions,
  probePythonEnv,
  probePythonLocation,
  pythonCalculate,
  pythonGetStats,
  pythonReadMeta,
  removePythonInterpreter,
  selectPythonInterpreter,
  startPythonRuntime,
  stopPythonRuntime
} from './pythonRuntime'
import type {
  PythonAddInterpreterRequest,
  PythonCreateEnvRequest,
  PythonDiscoverExistingRequest,
  PythonListVersionsRequest
} from '../shared/ipc'
import { installAppMenu, installTextMenu } from './appMenu'
import appIconPath from '../../resources/icon.png?asset'

const DEMO_INDICATOR = `"""Demo SMA — sample for the Python indicator runtime."""

from hivelogic import IndicatorContext, Inputs, Int, indicator
from hivelogic.ta import sma


class Params(Inputs):
    length = Int(20, min=1, label="Length")


@indicator("Demo SMA", id="demo_sma", short_name="SMA", lookback=Params.length)
def calculate(ctx: IndicatorContext[Params]) -> None:
    average = sma(list(ctx.bars.close), ctx.inputs.length)
    ctx.plot.line(average, "SMA", key="sma", color="#f0c14a")
`

const TITLE_BAR_HEIGHT = 44

function getChrome(): WindowChrome {
  if (process.platform === 'darwin') {
    return {
      platform: 'darwin',
      usesNativeControls: true,
      leftInset: 78,
      rightInset: 0,
      titleBarHeight: TITLE_BAR_HEIGHT
    }
  }
  // Win/Linux (TradingView-style): frameless + in-app window controls; no OS title/menu shell.
  return {
    platform: process.platform,
    usesNativeControls: false,
    leftInset: 0,
    rightInset: 0,
    titleBarHeight: TITLE_BAR_HEIGHT
  }
}

function resolveAppIcon(): Electron.NativeImage | undefined {
  if (!existsSync(appIconPath)) return undefined
  const image = nativeImage.createFromPath(appIconPath)
  return image.isEmpty() ? undefined : image
}

/** The busy renderer never gets a frame, so the startup animation lives in its own window. */
let splashWindow: BrowserWindow | null = null
let revealActiveMain: (() => void) | null = null

function closeSplash(): void {
  const splash = splashWindow
  splashWindow = null
  if (splash && !splash.isDestroyed()) splash.destroy()
}

function initialWindowBounds(): Electron.Rectangle {
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.min(1440, area.width)
  const height = Math.min(900, area.height)
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height
  }
}

function splashDocument(): string {
  const icon = resolveAppIcon()
  const iconUrl = icon ? icon.toDataURL() : ''
  const mark = iconUrl
    ? `<img src="${iconUrl}" alt="" width="64" height="64" />`
    : ''
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <style>
    html, body {
      margin: 0;
      width: 100%;
      height: 100%;
      background: #1e1e1e;
      color: #cccccc;
      color-scheme: dark;
      font-family: 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
    }
    #boot {
      position: fixed;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 16px;
    }
    .boot-mark { position: relative; width: 76px; height: 76px; }
    .boot-mark img {
      position: absolute;
      left: 6px;
      top: 6px;
      width: 64px;
      height: 64px;
      border-radius: 14px;
    }
    .boot-ring {
      position: absolute;
      inset: 0;
      border-radius: 50%;
      border: 2px solid rgba(55, 148, 255, 0.18);
      border-top-color: #3794ff;
      animation: boot-spin 0.9s linear infinite;
    }
    .boot-name { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: 0.02em; }
    .boot-name span { color: #3794ff; }
    .boot-hint { margin: 0; font-size: 12px; color: #8b8b8b; }
    @keyframes boot-spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) {
      .boot-ring { animation: none; border-color: #3794ff; }
    }
  </style>
</head>
<body>
  <div id="boot" role="status" aria-label="正在启动">
    <div class="boot-mark">
      <div class="boot-ring"></div>
      ${mark}
    </div>
    <p class="boot-name"><span>Hive</span>Logic</p>
    <p class="boot-hint">正在启动</p>
  </div>
</body>
</html>`
}

function applyPlatformChrome(options: Electron.BrowserWindowConstructorOptions): void {
  if (process.platform === 'darwin') {
    options.titleBarStyle = 'hiddenInset'
    options.trafficLightPosition = { x: 14, y: 12 }
  } else {
    options.frame = false
  }
}

function openSplash(bounds: Electron.Rectangle): void {
  closeSplash()
  const splashOptions: Electron.BrowserWindowConstructorOptions = {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'HiveLogic',
    backgroundColor: '#1e1e1e',
    autoHideMenuBar: true,
    resizable: true,
    fullscreenable: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  }
  applyPlatformChrome(splashOptions)
  const splash = new BrowserWindow(splashOptions)
  splashWindow = splash
  const showSplash = (): void => {
    if (splash.isDestroyed() || splash.isVisible()) return
    splash.show()
  }
  splash.once('ready-to-show', showSplash)
  const showTimer = setTimeout(showSplash, 400)
  splash.once('closed', () => clearTimeout(showTimer))
  splash.on('closed', () => {
    if (splashWindow === splash) splashWindow = null
  })
  void splash.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashDocument())}`)
}

function createWindow(): void {
  const icon = resolveAppIcon()
  const bounds = initialWindowBounds()
  openSplash(bounds)
  const windowOptions: Electron.BrowserWindowConstructorOptions = {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'HiveLogic',
    backgroundColor: '#1e1e1e',
    autoHideMenuBar: true,
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  }

  applyPlatformChrome(windowOptions)

  let mainWindow: BrowserWindow
  try {
    mainWindow = new BrowserWindow(windowOptions)
  } catch (error) {
    broadcastAppLog('main', `BrowserWindow create failed: ${String(error)}`, 'error')
    closeSplash()
    // Last-resort: framed window so the app still opens.
    mainWindow = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      show: true,
      webPreferences: windowOptions.webPreferences
    })
  }

  mainWindow.webContents.setBackgroundThrottling(false)
  const owner = mainWindow.webContents
  installTextMenu(mainWindow)
  if (is.dev && ['darwin', 'win32'].includes(process.platform)) installBridge(owner, root => watchedIndicatorsDir === resolve(root, 'indicators'))
  // Electron cannot await beforeunload. Ask this window to drain its own
  // exercise queue before retrying the native close (including Cmd+Q).
  let ready = false, pending = false, approved = false, quitting = false
  const onQuit = () => { quitting = true }
  app.on('before-quit', onQuit)
  mainWindow.once('closed', () => app.off('before-quit', onQuit))
  owner.ipc.on(IPC.uiReady, () => { ready = true })
  mainWindow.on('close', event => {
    if (approved || !ready || owner.isDestroyed() || owner.isCrashed()) return
    event.preventDefault()
    if (pending) return
    pending = true
    owner.send(IPC.flushExercises)
  })
  owner.ipc.on(IPC.exercisesFlushed, (_, ok: boolean) => {
    if (!pending) return
    pending = false
    const quit = quitting
    quitting = false
    if (!ok) return
    approved = true
    if (quit) app.quit()
    else mainWindow.close()
    approved = false
  })
  const releaseLanguage = () => { if (language?.sender === owner) disposeLanguage() }
  owner.once('destroyed', releaseLanguage)
  owner.on('render-process-gone', releaseLanguage)
  owner.on('did-start-navigation', (_, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) {
      ready = pending = false
      releaseLanguage()
    }
  })

  let revealed = false
  let handoff: ReturnType<typeof setTimeout> | undefined
  let failSafe: ReturnType<typeof setTimeout> | undefined
  const reveal = (): void => {
    if (revealed || mainWindow.isDestroyed()) return
    revealed = true
    clearTimeout(failSafe)
    const splash = splashWindow
    if (splash && !splash.isDestroyed()) {
      if (splash.isMaximized()) mainWindow.maximize()
      else mainWindow.setBounds(splash.getBounds())
      splash.setAlwaysOnTop(true, 'floating')
    }
    if (!mainWindow.isVisible()) mainWindow.show()
    handoff = setTimeout(() => {
      if (!mainWindow.isDestroyed()) mainWindow.focus()
      closeSplash()
    }, 200)
  }
  revealActiveMain = reveal
  // Vue mounts only after the chart bundle and Monaco finish evaluating.
  failSafe = setTimeout(reveal, 20_000)

  splashWindow?.on('close', () => {
    if (revealed || mainWindow.isDestroyed()) return
    revealed = true
    clearTimeout(failSafe)
    splashWindow = null
    mainWindow.destroy()
  })

  mainWindow.on('closed', () => {
    clearTimeout(failSafe)
    clearTimeout(handoff)
    if (revealActiveMain === reveal) revealActiveMain = null
    closeSplash()
  })

  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (isMainFrame === false) return
    broadcastAppLog('main', `did-fail-load code=${code} ${desc} ${url}`, 'error')
    reveal()
  })

  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    broadcastAppLog('main', `render-process-gone ${JSON.stringify(details)}`, 'error')
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  if (is.dev) installModels(owner, rendererUrl || pathToFileURL(join(__dirname, '../renderer/index.html')).href)
  broadcastAppLog('main', `is.dev=${is.dev} rendererUrl=${rendererUrl}`, 'info')

  if (is.dev && rendererUrl) {
    void mainWindow.loadURL(rendererUrl).catch((error) => {
      broadcastAppLog('main', `loadURL failed: ${String(error)}`, 'error')
      reveal()
    })
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html')).catch((error) => {
      broadcastAppLog('main', `loadFile failed: ${String(error)}`, 'error')
      reveal()
    })
  }
}

function toWorkspaceResult(dir: string): WorkspaceResult {
  return { path: dir, name: basename(dir) }
}

let language: ReturnType<typeof createLanguageSession> | undefined
function disposeLanguage() {
  language?.stop()
  language = undefined
}
let indicatorWatcher: FSWatcher | null = null
let watchedIndicatorsDir: string | null = null
let workspaceEpoch = 0
let previewDirectory: string | undefined
/** Paths we wrote ourselves — ignore fs.watch echo briefly. */
const selfWriteIgnoreUntil = new Map<string, number>()

function stopWatchingIndicators(): void {
  workspaceEpoch++
  disposeLanguage()
  indicatorWatcher?.close()
  indicatorWatcher = null
  watchedIndicatorsDir = null
  previewDirectory = undefined
}

function startWatchingIndicators(workspacePath: string, win: BrowserWindow | null): void {
  const dir = ensureIndicatorsDir(workspacePath)
  if (watchedIndicatorsDir === dir && indicatorWatcher) return
  stopWatchingIndicators()
  watchedIndicatorsDir = dir
  try {
    indicatorWatcher = watch(workspacePath, { recursive: true }, (event, filename) => {
      if (!filename || !win || win.isDestroyed() || win.webContents.isDestroyed()) return
      const rel = String(filename).replaceAll('\\', '/')
      if (!/^(library|research|strategies|indicators)(\/|$)/.test(rel) || /(^|\/)(\.|__pycache__)/.test(rel)) return
      const path = join(workspacePath, rel)
      if (/\.pyi?$/i.test(rel)) {
        void language?.handle({ kind: 'disk', path, created: event === 'rename' && existsSync(path) })
          .catch(() => undefined)
      }
      const until = selfWriteIgnoreUntil.get(path)
      if (until && Date.now() < until && existsSync(path)) return
      selfWriteIgnoreUntil.delete(path)
      win.webContents.send(IPC.indicatorFileChanged, { path, event: rel.endsWith('.py') ? 'source' : 'tree' })
    })
  } catch (error) {
    broadcastAppLog('main', `工作区监听失败: ${String(error)}`, 'error')
  }
}

function ensureIndicatorsDir(workspacePath: string): string {
  const indicators = join(workspacePath, 'indicators')
  if (!existsSync(indicators)) {
    mkdirSync(indicators, { recursive: true })
  }
  return indicators
}

function ensureStrategiesDir(workspacePath: string): string {
  const strategies = join(workspacePath, 'strategies')
  if (!existsSync(strategies)) {
    mkdirSync(strategies, { recursive: true })
  }
  return strategies
}

const TREE_SKIP = new Set([
  '.git',
  '.venv',
  'venv',
  'node_modules',
  '__pycache__',
  '.DS_Store',
  '.pytest_cache',
  '.mypy_cache'
])

function buildWorkspaceTree(dir: string, depth = 0): WorkspaceTreeNode[] {
  if (!existsSync(dir)) return []
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const dirs: WorkspaceTreeNode[] = []
  const files: WorkspaceTreeNode[] = []
  for (const name of names) {
    if (TREE_SKIP.has(name) || name.startsWith('.')) {
      // Keep .hivelogic and .gitignore visible in explorer (Grok-style shows project meta).
      if (name !== '.hivelogic' && name !== '.gitignore') continue
    }
    const full = join(dir, name)
    let st
    try {
      st = lstatSync(full)
    } catch {
      continue
    }
    if (st.isDirectory()) {
      dirs.push({
        name,
        path: full,
        kind: 'dir',
        children: buildWorkspaceTree(full, depth + 1)
      })
    } else if (st.isFile()) {
      files.push({ name, path: full, kind: 'file', size: st.size })
    }
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name))
  files.sort((a, b) => a.name.localeCompare(b.name))
  return [...dirs, ...files]
}

function ensureDemoFile(workspacePath: string): string {
  const indicators = ensureIndicatorsDir(workspacePath)
  const demoPath = join(indicators, 'demo.py')
  if (!existsSync(demoPath)) {
    writeFileSync(demoPath, DEMO_INDICATOR, 'utf-8')
  }
  return demoPath
}

/** Copy bundled template into a user-chosen folder without overwriting existing files. */
function seedWorkspaceFromTemplate(targetDir: string): void {
  const template = resolveWorkspaceTemplatePath()
  if (!template || resolve(template) === resolve(targetDir)) {
    ensureDemoFile(targetDir)
    mkdirSync(join(targetDir, 'strategies'), { recursive: true })
    return
  }

  for (const name of listSeedEntries(template)) {
    const src = join(template, name)
    const dest = join(targetDir, name)
    if (existsSync(dest)) continue
    cpSync(src, dest, {
      recursive: true,
      filter: path => path !== join(template, '.hivelogic', 'learning')
    })
  }

  ensureDemoFile(targetDir)
  mkdirSync(join(targetDir, 'strategies'), { recursive: true })
}

function windowFromEvent(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

function registerIpc(): void {
  ipcMain.on(IPC.uiReady, () => {
    revealActiveMain?.()
  })

  ipcMain.handle(IPC.getChrome, (): WindowChrome => getChrome())

  ipcMain.handle(IPC.windowMinimize, (event) => {
    windowFromEvent(event)?.minimize()
  })

  ipcMain.handle(IPC.windowMaximize, (event) => {
    const win = windowFromEvent(event)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })

  ipcMain.handle(IPC.windowClose, (event) => {
    windowFromEvent(event)?.close()
  })

  ipcMain.handle(IPC.windowIsMaximized, (event): boolean => {
    return windowFromEvent(event)?.isMaximized() ?? false
  })

  // Keep chapter changes, completion toggles and resets in arrival order.
  let progressQueue: Promise<void> = Promise.resolve()
  ipcMain.handle(IPC.courses, async (event, root: string, request: CourseRequest) => {
    const epoch = workspaceEpoch
    const active = () => epoch === workspaceEpoch && watchedIndicatorsDir === resolve(root, 'indicators')
    if (!active()) throw new Error('工作区已切换，请重新打开教材')
    const templates = app.isPackaged ? join(process.resourcesPath, 'courses') : resolve(app.getAppPath(), '../courses')
    const local = resolve(root, 'courses')
    if (request.action === 'startExercise' || request.action === 'previewReveal') {
      if (request.action === 'previewReveal' || request.preview) {
        if (!previewDirectory) throw Error('请重新打开预览')
        if (request.action === 'previewReveal') return previewReveal(previewDirectory, request.key, request.target)
        return startExercise(previewDirectory, request.id, request.chapter, request.exercise, request.stage)
      }
      return startExercise(join(local, idOf(request.id)), request.id, request.chapter, request.exercise, request.stage)
    }
    if (request.action === 'resetExercise' || request.action === 'readExercise' || request.action === 'saveExercise' || request.action === 'saveExerciseDraft' || request.action === 'revealExercise') {
      return exerciseRequest(local, request, active)
    }
    if (request.action === 'save' || request.action === 'reset' || request.action === 'setReview') {
      const task = progressQueue.then(async () => {
        if (!active()) throw new Error('工作区已切换')
        if (request.action === 'save' && !request.progress) throw new Error('缺少学习记录')
        if (request.action === 'setReview') {
          await saveProgress(local, request.id, undefined, { chapter: request.chapter, review: request.value })
        } else if (request.action === 'save') {
          await saveProgress(local, request.id, request.progress, { reading: request.reading, complete: request.complete })
        } else await saveProgress(local, request.id)
      })
      progressQueue = task.catch(() => {})
      await task
      return { saved: true }
    }
    await progressQueue
    if (!active()) throw new Error('工作区已切换')
    if (request.action === 'exerciseSummary') return { summaries: await exerciseSummary(local, request.id) }
    if (request.action === 'extract') {
      await extractExample(local, request.id, request.chapter, request.file, request.name, request.source)
      return { saved: true }
    }
    if (request.action === 'preview') {
      const owner = windowFromEvent(event)
      if (!owner) throw new Error('教材窗口已关闭')
      const selected = await dialog.showOpenDialog(owner, {
        title: '选择教材目录中的 course.json', properties: ['openFile'],
        filters: [{ name: '教材清单', extensions: ['json'] }]
      })
      if (selected.canceled || !active()) return catalogue(templates, local)
      const file = selected.filePaths[0]
      if (basename(file) !== 'course.json') throw new Error('请选择 course.json')
      previewDirectory = dirname(file)
      return readCourseDirectory(previewDirectory)
    }
    if (request.action === 'previewChapter') {
      if (!previewDirectory) throw new Error('请重新选择教材清单')
      return readCourseDirectory(previewDirectory, request.chapter)
    }
    if (request.action === 'read') return readLesson(local, request.id, request.chapter)
    if (request.action === 'add') await addCourse(templates, local, request.id)
    if (request.action === 'remove') {
      await removeCourse(templates, local, request.id, async path => {
        const owner = windowFromEvent(event)
        if (!owner) throw new Error('教材窗口已关闭')
        const answer = await dialog.showMessageBox(owner, {
          type: 'warning', buttons: ['取消', '移到回收站'], cancelId: 0, defaultId: 0,
          message: '移除这份教材及其中的个人修改？',
          detail: path + '\n只移除这个目录。学习进度、个人练习、其他教材、内置模板和已提取的指标不受影响。'
        })
        if (answer.response === 1 && !owner.isDestroyed() && active()) await shell.trashItem(path)
      })
    }
    return catalogue(templates, local)
  })

  ipcMain.handle(IPC.openWorkspace, async (): Promise<WorkspaceResult | null> => {
    const result = await dialog.showOpenDialog({
      title: '打开工作区',
      properties: ['openDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const dir = result.filePaths[0]
    ensureDemoFile(dir)
    return toWorkspaceResult(dir)
  })

  ipcMain.handle(IPC.createWorkspace, async (): Promise<WorkspaceResult | null> => {
    const result = await dialog.showOpenDialog({
      title: '选择空文件夹作为新工作区',
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const dir = result.filePaths[0]
    seedWorkspaceFromTemplate(dir)
    return toWorkspaceResult(dir)
  })

  ipcMain.handle(IPC.getDefaultWorkspace, async (): Promise<WorkspaceResult | null> => {
    const dir = resolveDefaultWorkspacePath()
    if (!dir) return null
    return toWorkspaceResult(dir)
  })

  ipcMain.on(IPC.saveLayoutOnExit, (event, root: string, json: string) => {
    try {
      const dir = join(root, '.hivelogic')
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'local.json'), json, 'utf-8')
      event.returnValue = true
    } catch (error) {
      console.error('Failed to save workspace layout on exit', error)
      event.returnValue = false
    }
  })

  ipcMain.handle(IPC.existingFiles, (_event, paths: string[]) =>
    paths.filter(path => {
      try { return statSync(path).isFile() } catch { return false }
    })
  )

  ipcMain.on(IPC.confirmEditor, (event, paths: string[], run: boolean) => {
    const owner = windowFromEvent(event)
    if (!owner) { event.returnValue = 'cancel'; return }
    const choice = dialog.showMessageBoxSync(owner, {
      type: 'question', defaultId: 0, cancelId: 2, noLink: true,
      message: run ? '策略或公共算法有未保存的修改' : '保存对以下文件的修改吗？',
      detail: paths.join('\n') + (run ? '\n使用已保存版本会保留编辑器中的草稿。' : '\n选择不保存将丢失未保存的修改。'),
      buttons: run ? ['保存后运行', '使用已保存版本', '取消'] : ['保存', '不保存', '取消']
    })
    event.returnValue = ['save', 'skip', 'cancel'][choice] ?? 'cancel'
  })

  ipcMain.on(IPC.saveEditorFile, (event, path: string, text: string, disk: string) => {
    try {
      const current = readFileSync(path, 'utf-8')
      if (current !== disk && current !== text) {
        const owner = windowFromEvent(event)
        const choice = owner ? dialog.showMessageBoxSync(owner, {
          type: 'warning', defaultId: 2, cancelId: 2, noLink: true,
          message: '文件已被外部修改',
          detail: path + '\n使用本地更改会覆盖磁盘文件。使用外部更改会替换编辑器草稿。取消可保留两个版本。',
          buttons: ['使用本地更改', '使用外部更改', '取消']
        }) : 2
        if (choice === 2) { event.returnValue = { cancelled: true }; return }
        if (readFileSync(path, 'utf-8') !== current) throw new Error('文件再次发生变化，请重新保存。')
        if (choice === 1) { event.returnValue = { external: current }; return }
      }
      if (current !== text) {
        writeFileSync(path, text, 'utf-8')
        selfWriteIgnoreUntil.set(path, Date.now() + 1000)
      }
      event.returnValue = null
    } catch (error) {
      event.returnValue = String(error)
    }
  })

  ipcMain.handle(IPC.readTextFile, async (_event, filePath: string): Promise<string> => {
    return readFileSync(filePath, 'utf-8')
  })

  ipcMain.handle(
    IPC.writeTextFile,
    async (_event, filePath: string, content: string): Promise<void> => {
      selfWriteIgnoreUntil.set(filePath, Date.now() + 1000)
      mkdirSync(dirname(filePath), { recursive: true })
      writeFileSync(filePath, content, 'utf-8')
    }
  )

  ipcMain.handle(IPC.watchIndicators, async (event, workspacePath: string): Promise<void> => {
    disposeLanguage()
    startWatchingIndicators(workspacePath, windowFromEvent(event))
  })

  ipcMain.handle(IPC.language, ({ sender }, root: string, op: import('../shared/language').LanguageOperation) => {
    if (!watchedIndicatorsDir || resolve(root, 'indicators') !== watchedIndicatorsDir) return null
    if (!language) {
      language = createLanguageSession(root, sender)
    }
    if (language.sender !== sender || language.root !== root) return null
    return language.handle(op)
  })

  ipcMain.handle(IPC.unwatchIndicators, async (): Promise<void> => {
    stopWatchingIndicators()
  })

  ipcMain.handle(
    IPC.listIndicators,
    async (_event, workspacePath: string): Promise<IndicatorFile[]> => {
      return listPyFilesInDir(ensureIndicatorsDir(workspacePath))
    }
  )

  ipcMain.handle(
    IPC.listStrategies,
    async (_event, workspacePath: string): Promise<StrategyFile[]> => {
      return listPyFilesInDir(ensureStrategiesDir(workspacePath))
    }
  )

  ipcMain.handle(
    IPC.listWorkspaceTree,
    async (_event, workspacePath: string): Promise<WorkspaceTreeNode[]> => {
      if (!existsSync(workspacePath) || !statSync(workspacePath).isDirectory()) {
        return []
      }
      for (const name of ['library', 'research']) {
        const dir = join(workspacePath, name)
        if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      }
      return buildWorkspaceTree(workspacePath)
    }
  )

  ipcMain.handle(IPC.ensureDemoIndicator, async (_event, workspacePath: string): Promise<string> => {
    if (!existsSync(workspacePath) || !statSync(workspacePath).isDirectory()) {
      throw new Error(`工作区不存在: ${workspacePath}`)
    }
    return ensureDemoFile(workspacePath)
  })

  ipcMain.handle(IPC.workspaceExists, async (_event, workspacePath: string): Promise<boolean> => {
    return existsSync(workspacePath) && statSync(workspacePath).isDirectory()
  })

  ipcMain.handle(IPC.pythonGetStatus, async () => getPythonStatus())
  ipcMain.handle(IPC.pythonStart, async () => startPythonRuntime())
  ipcMain.handle(IPC.pythonStop, async () => stopPythonRuntime())
  ipcMain.handle(IPC.pythonGetStats, async () => pythonGetStats())
  const sessions = new WeakMap<Electron.WebContents, StudyJobs>()
  function studies(sender: Electron.WebContents) {
    const existing = sessions.get(sender)
    if (existing) return existing
    const jobs = new StudyJobs(event => {
      if (!sender.isDestroyed()) sender.send(IPC.studyProgress, event)
    })
    sessions.set(sender, jobs)
    sender.once('destroyed', () => jobs.dispose())
    sender.on('render-process-gone', () => jobs.dispose())
    sender.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) jobs.dispose()
    })
    return jobs
  }
  function checkWorkspace(workspace: string) {
    if (!watchedIndicatorsDir || resolve(workspace, 'indicators') !== watchedIndicatorsDir)
      throw new Error('工作区已切换，请重新打开研究')
  }
  ipcMain.handle(IPC.workspaceFile, (_, workspace: string, action: import('../shared/ipc').FileAction) => {
    checkWorkspace(workspace)
    return applyFileAction(workspace, action, shell)
  })
  ipcMain.handle(IPC.createScript, (_event, workspace: string, folder: 'indicators' | 'strategies', filename: string, source: string, subdir?: string) => {
    checkWorkspace(workspace)
    return createScript(workspace, folder, filename, source, subdir)
  })
  ipcMain.handle(IPC.describeStrategy, ({ sender }, workspace: string, strategy: string, id: string) => {
    checkWorkspace(workspace)
    return studies(sender).describe(id, workspace, strategy)
  })
  ipcMain.handle(IPC.pythonStudy, ({ sender }, body: StudyRequest, id: string) => {
    checkWorkspace(body.workspace)
    return studies(sender).run(id, body, async (signal, progress) => {
      const snapshot = body.history
        ? await prepareHistory(join(app.getPath('userData'), 'history.sqlite'), body, undefined, signal, progress)
        : undefined
      checkWorkspace(body.workspace)
      return snapshot
    })
  })
  ipcMain.on(IPC.releaseStudy, ({ sender }, id: string) => sessions.get(sender)?.release(id))
  ipcMain.handle(IPC.studyPage, ({ sender }, id: string, table: StudyTable, index: number) =>
    studies(sender).page(id, table, index))
  ipcMain.handle(IPC.pythonCalculate, async (_event, body: PythonCalculateRequest) =>
    pythonCalculate(body)
  )
  ipcMain.handle(IPC.pythonReadMeta, async (_event, body: PythonReadMetaRequest) =>
    pythonReadMeta(body)
  )
  ipcMain.handle(IPC.pythonProbeEnv, async () => probePythonEnv())
  async function refreshLanguage<T>(change: Promise<T>) {
    const result = await change
    language?.start()
    return result
  }
  ipcMain.handle(IPC.pythonSelectInterpreter, async (_event, pythonPath: string) =>
    refreshLanguage(selectPythonInterpreter(pythonPath))
  )
  ipcMain.handle(IPC.pythonInstallSdk, async () => refreshLanguage(installHiveLogicSdk()))
  ipcMain.handle(IPC.pythonUninstallSdk, async () => refreshLanguage(uninstallHiveLogicSdk()))
  ipcMain.handle(IPC.pythonCreateVenv, async (_event, basePython?: string) =>
    refreshLanguage(createSdkVenv(basePython))
  )
  ipcMain.handle(IPC.pythonCreateEnv, async (_event, body: PythonCreateEnvRequest) =>
    refreshLanguage(createPythonEnv(body))
  )
  ipcMain.handle(IPC.pythonAddInterpreter, async (_event, body: PythonAddInterpreterRequest) =>
    refreshLanguage(addPythonInterpreter(body))
  )
  ipcMain.handle(IPC.pythonRemoveInterpreter, async (_event, id: string) =>
    refreshLanguage(removePythonInterpreter(id))
  )
  ipcMain.handle(IPC.pythonBrowseExecutable, async () => browsePythonExecutable())
  ipcMain.handle(IPC.pythonBrowseDirectory, async (_event, title?: string) =>
    browseDirectory(title)
  )
  ipcMain.handle(IPC.pythonProbeLocation, async (_event, location: string) =>
    probePythonLocation(location)
  )
  ipcMain.handle(IPC.pythonListVersions, async (_event, body: PythonListVersionsRequest) =>
    listPythonVersions(body)
  )
  ipcMain.handle(IPC.pythonDiscoverExisting, async (_event, body: PythonDiscoverExistingRequest) =>
    discoverExistingPython(body)
  )
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.hivelogic.client')
  installAppMenu()

  const dockIcon = resolveAppIcon()
  if (process.platform === 'darwin' && app.dock && dockIcon) {
    app.dock.setIcon(dockIcon)
  }

  app.on('browser-window-created', (_event, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerIpc()
  createWindow()
  void probePythonEnv().catch((error) => {
    broadcastAppLog('main', `python env probe failed: ${String(error)}`, 'error')
  })
  void startPythonRuntime().catch((error) => {
    broadcastAppLog('main', `python runtime start failed: ${String(error)}`, 'error')
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('will-quit', () => {
  stopWatchingIndicators()
  void stopPythonRuntime()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

process.on('uncaughtException', (error) => {
  broadcastAppLog('main', `uncaughtException: ${String(error)}`, 'error')
})

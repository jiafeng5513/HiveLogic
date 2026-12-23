import { createStrategy } from './createStrategy'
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
import { installAppMenu } from './appMenu'
import appIconPath from '../../resources/icon.png?asset'

const DEMO_INDICATOR = `"""Demo SMA — sample for the Python indicator runtime."""

from hivelogic.ta import sma

META = {
    "id": "demo_sma",
    "name": "Demo SMA",
    "shortName": "SMA",
    "placement": "overlay",
    "lookback": 20,
    "inputs": {
        "length": {"default": 20, "kind": "int", "min": 1, "label": "Length"},
    },
    "plots": [
        {"key": "sma", "title": "SMA", "color": 0},
    ],
}


def calculate(bars, inputs):
    try:
        length = int(inputs.get("length", 20))
    except (TypeError, ValueError):
        length = 20
    if length < 1:
        length = 1
    closes = [float(bar["close"]) for bar in bars]
    return {"sma": sma(closes, length)}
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

let studyWatcher: FSWatcher | null = null
let indicatorWatcher: FSWatcher | null = null
let watchedIndicatorsDir: string | null = null
/** Paths we wrote ourselves — ignore fs.watch echo briefly. */
const selfWriteIgnoreUntil = new Map<string, number>()

function stopWatchingIndicators(): void {
  studyWatcher?.close()
  studyWatcher = null
  indicatorWatcher?.close()
  indicatorWatcher = null
  watchedIndicatorsDir = null
}

function startWatchingIndicators(workspacePath: string, win: BrowserWindow | null): void {
  const dir = ensureIndicatorsDir(workspacePath)
  if (watchedIndicatorsDir === dir && indicatorWatcher) return
  stopWatchingIndicators()
  watchedIndicatorsDir = dir
  try {
    indicatorWatcher = watch(dir, { persistent: true }, (_event, filename) => {
      if (!filename) return
      const name = String(filename)
      if (!name.endsWith('.py')) return
      const full = join(dir, name)
      const until = selfWriteIgnoreUntil.get(full) ?? 0
      if (Date.now() < until) return
      const target = win && !win.isDestroyed() ? win : BrowserWindow.getAllWindows()[0]
      if (!target || target.isDestroyed()) return
      try {
        const { webContents } = target
        if (!webContents || webContents.isDestroyed()) return
        webContents.send(IPC.indicatorFileChanged, { path: full, event: String(_event) })
      } catch {
        /* destroyed race */
      }
    })
  } catch (error) {
    broadcastAppLog('main', `watch indicators failed: ${String(error)}`, 'error')
    stopWatchingIndicators()
  }
  try {
    studyWatcher = watch(workspacePath, { persistent: false, recursive: true }, (_, filename) => {
      if (!filename || !win || win.isDestroyed() || win.webContents.isDestroyed()) return
      const rel = String(filename).replaceAll('\\', '/')
      if (!/^(library|research|strategies)\/.*\.py$/.test(rel) && rel !== 'indicators/breakout.py') return
      win.webContents.send(IPC.indicatorFileChanged, { path: join(workspacePath, rel), event: 'source' })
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

function listPyFilesInDir(dir: string): IndicatorFile[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.endsWith('.py'))
    .map((name) => ({
      name,
      path: join(dir, name)
    }))
    .filter((item) => {
      try {
        return statSync(item.path).isFile()
      } catch {
        return false
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

function buildWorkspaceTree(dir: string, depth = 0): WorkspaceTreeNode[] {
  if (depth > 8 || !existsSync(dir)) return []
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
      st = statSync(full)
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
      files.push({ name, path: full, kind: 'file' })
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
    cpSync(src, dest, { recursive: true })
  }

  ensureDemoFile(targetDir)
  mkdirSync(join(targetDir, 'strategies'), { recursive: true })
}

function windowFromEvent(event: Electron.IpcMainInvokeEvent): BrowserWindow | null {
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
    startWatchingIndicators(workspacePath, windowFromEvent(event))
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
  ipcMain.handle(IPC.createStrategy, (_event, workspace: string, filename: string, source: string) => {
    checkWorkspace(workspace)
    return createStrategy(workspace, filename, source)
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
  ipcMain.handle(IPC.pythonSelectInterpreter, async (_event, pythonPath: string) =>
    selectPythonInterpreter(pythonPath)
  )
  ipcMain.handle(IPC.pythonInstallSdk, async () => installHiveLogicSdk())
  ipcMain.handle(IPC.pythonUninstallSdk, async () => uninstallHiveLogicSdk())
  ipcMain.handle(IPC.pythonCreateVenv, async (_event, basePython?: string) =>
    createSdkVenv(basePython)
  )
  ipcMain.handle(IPC.pythonCreateEnv, async (_event, body: PythonCreateEnvRequest) =>
    createPythonEnv(body)
  )
  ipcMain.handle(IPC.pythonAddInterpreter, async (_event, body: PythonAddInterpreterRequest) =>
    addPythonInterpreter(body)
  )
  ipcMain.handle(IPC.pythonRemoveInterpreter, async (_event, id: string) =>
    removePythonInterpreter(id)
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

app.on('before-quit', () => {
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

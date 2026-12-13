import { app, shell, BrowserWindow, ipcMain, dialog, nativeImage } from 'electron'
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

function createWindow(): void {
  const icon = resolveAppIcon()
  const windowOptions: Electron.BrowserWindowConstructorOptions = {
    width: 1440,
    height: 900,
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

  if (process.platform === 'darwin') {
    // Content flush to top; traffic lights inset; menus live in the OS menu bar.
    windowOptions.titleBarStyle = 'hiddenInset'
    windowOptions.trafficLightPosition = { x: 14, y: 12 }
  } else {
    // Win/Linux: no system title/menu frame — col-chrome + WindowControls fuse with tabs.
    windowOptions.frame = false
  }

  let mainWindow: BrowserWindow
  try {
    mainWindow = new BrowserWindow(windowOptions)
  } catch (error) {
    console.error('[main] BrowserWindow create failed:', error)
    // Last-resort: framed window so the app still opens.
    mainWindow = new BrowserWindow({
      width: 1440,
      height: 900,
      show: true,
      webPreferences: windowOptions.webPreferences
    })
  }

  const reveal = (): void => {
    if (mainWindow.isDestroyed()) return
    if (!mainWindow.isVisible()) mainWindow.show()
    mainWindow.focus()
  }

  mainWindow.on('ready-to-show', reveal)
  // Failsafe: some environments never emit ready-to-show.
  setTimeout(reveal, 1500)

  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error('[main] did-fail-load', { code, desc, url })
    reveal()
  })

  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('[main] render-process-gone', details)
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  console.log('[main] is.dev=', is.dev, 'rendererUrl=', rendererUrl)

  if (is.dev && rendererUrl) {
    void mainWindow.loadURL(rendererUrl).catch((error) => {
      console.error('[main] loadURL failed:', error)
      reveal()
    })
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html')).catch((error) => {
      console.error('[main] loadFile failed:', error)
      reveal()
    })
  }
}

function toWorkspaceResult(dir: string): WorkspaceResult {
  return { path: dir, name: basename(dir) }
}

let indicatorWatcher: FSWatcher | null = null
let watchedIndicatorsDir: string | null = null
/** Paths we wrote ourselves — ignore fs.watch echo briefly. */
const selfWriteIgnoreUntil = new Map<string, number>()

function stopWatchingIndicators(): void {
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
      target.webContents.send(IPC.indicatorFileChanged, { path: full, event: String(_event) })
    })
  } catch (error) {
    console.error('[main] watch indicators failed', error)
    stopWatchingIndicators()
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
  try {
    probePythonEnv()
  } catch (error) {
    console.error('[main] python env probe failed', error)
  }
  void startPythonRuntime().catch((error) => {
    console.error('[main] python runtime start failed', error)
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
  console.error('[main] uncaughtException', error)
})

import { app, shell, BrowserWindow, ipcMain, dialog, nativeImage } from 'electron'
import { join, basename, resolve } from 'path'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  statSync,
  cpSync
} from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import {
  IPC,
  type IndicatorFile,
  type PythonCalculateRequest,
  type WindowChrome,
  type WorkspaceResult
} from '../shared/ipc'
import {
  listSeedEntries,
  resolveDefaultWorkspacePath,
  resolveWorkspaceTemplatePath
} from './workspacePaths'
import {
  getStatus as getPythonStatus,
  pythonCalculate,
  pythonGetStats,
  startPythonRuntime,
  stopPythonRuntime
} from './pythonRuntime'
import appIconPath from '../../resources/icon.png?asset'

const DEMO_INDICATOR = `"""Demo SMA — P1 sample for the Python indicator runtime."""

META = {
    "id": "demo_sma",
    "name": "Demo SMA",
    "placement": "overlay",
    "inputs": {
        "length": {"default": 20, "kind": "int", "min": 1},
    },
    "plots": [
        {"key": "sma", "title": "SMA"},
    ],
}


def calculate(bars, inputs):
    """Return series aligned with bars; warm-up uses None."""
    length = int(inputs.get("length", 20))
    if length < 1:
        length = 1

    closes = [float(bar["close"]) for bar in bars]
    n = len(closes)
    sma = [None] * n
    if n == 0:
        return {"sma": sma}

    running = 0.0
    for i, close in enumerate(closes):
        running += close
        if i >= length:
            running -= closes[i - length]
        if i >= length - 1:
            sma[i] = running / length
    return {"sma": sma}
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
  // Windows/Linux: frameless + in-app window controls (more reliable than titleBarOverlay).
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
    windowOptions.titleBarStyle = 'hiddenInset'
    windowOptions.trafficLightPosition = { x: 14, y: 12 }
  } else {
    // Win/Linux: fully custom chrome so Tab bar can fuse with the title area.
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

function ensureIndicatorsDir(workspacePath: string): string {
  const indicators = join(workspacePath, 'indicators')
  if (!existsSync(indicators)) {
    mkdirSync(indicators, { recursive: true })
  }
  return indicators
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
      writeFileSync(filePath, content, 'utf-8')
    }
  )

  ipcMain.handle(
    IPC.listIndicators,
    async (_event, workspacePath: string): Promise<IndicatorFile[]> => {
      const indicators = ensureIndicatorsDir(workspacePath)
      return readdirSync(indicators)
        .filter((name) => name.endsWith('.py'))
        .map((name) => ({
          name,
          path: join(indicators, name)
        }))
        .filter((item) => statSync(item.path).isFile())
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
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.hivelogic.client')

  const dockIcon = resolveAppIcon()
  if (process.platform === 'darwin' && app.dock && dockIcon) {
    app.dock.setIcon(dockIcon)
  }

  app.on('browser-window-created', (_event, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerIpc()
  createWindow()
  void startPythonRuntime().catch((error) => {
    console.error('[main] python runtime start failed', error)
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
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

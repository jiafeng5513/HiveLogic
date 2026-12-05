import { app, shell, BrowserWindow, ipcMain, dialog } from 'electron'
import { join, basename } from 'path'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, statSync } from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { IPC, type IndicatorFile, type WorkspaceResult } from '../shared/ipc'

const DEMO_INDICATOR = `"""HiveLogic demo indicator (placeholder).

Python runtime will execute this in a later iteration.
"""

def calculate(bars):
    # bars: list of OHLC dicts
    return []
`

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'HiveLogic',
    backgroundColor: '#1e1e1e',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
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

function registerIpc(): void {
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
    ensureDemoFile(dir)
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
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.hivelogic.client')

  app.on('browser-window-created', (_event, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

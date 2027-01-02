import { app, BrowserWindow, Menu, nativeImage, nativeTheme, type MenuItemConstructorOptions } from 'electron'
import appIconPath from '../../resources/icon.png?asset'

const APP_NAME = 'HiveLogic'

let aboutWindow: BrowserWindow | null = null

function aboutLabel(): string {
  return app.getLocale().toLowerCase().startsWith('zh') ? `关于 ${APP_NAME}` : `About ${APP_NAME}`
}

function showAbout(): void {
  if (aboutWindow && !aboutWindow.isDestroyed()) {
    aboutWindow.focus()
    return
  }

  const version = app.getVersion()
  const zh = app.getLocale().toLowerCase().startsWith('zh')
  const dark = nativeTheme.shouldUseDarkColors
  const icon = nativeImage.createFromPath(appIconPath)
  const iconUrl = icon.isEmpty() ? '' : icon.toDataURL()
  const versionText = zh ? `版本 ${version}` : `Version ${version}`
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body {
    margin: 0;
    height: 100%;
    background: ${dark ? '#2e2e30' : '#f2f2f4'};
    color: ${dark ? '#f5f5f7' : '#1d1d1f'};
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
    user-select: none;
  }
  body {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 28px 24px 20px;
  }
  img { width: 88px; height: 88px; }
  .name { margin-top: 14px; font-size: 13px; font-weight: 650; }
  .ver { margin-top: 4px; font-size: 11px; color: ${dark ? '#a1a1a6' : '#6e6e73'}; }
</style>
</head>
<body>
  ${iconUrl ? `<img src="${iconUrl}" alt="">` : ''}
  <div class="name">${APP_NAME}</div>
  <div class="ver">${versionText}</div>
</body>
</html>`

  aboutWindow = new BrowserWindow({
    width: 300,
    height: 230,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: aboutLabel(),
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 12, y: 12 },
    backgroundColor: dark ? '#2e2e30' : '#f2f2f4',
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  aboutWindow.on('closed', () => {
    aboutWindow = null
  })
  aboutWindow.once('ready-to-show', () => aboutWindow?.show())
  void aboutWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
}

/**
 * TradingView-style application menu:
 * - macOS needs native editing roles for Command shortcuts in text fields.
 * - Windows/Linux: no application menu (frameless + in-app chrome).
 */
export function installAppMenu(): void {
  if (process.platform === 'darwin') {
    // Menu roles (About / Hide / Quit) read app.name. package.json name is
    // hivelogic-client; force the menu-bar title without touching userData.
    const userData = app.getPath('userData')
    app.setName(APP_NAME)
    app.setPath('userData', userData)
    const template: MenuItemConstructorOptions[] = [
      {
        label: APP_NAME,
        submenu: [
          { label: aboutLabel(), click: () => showAbout() },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' }
        ]
      },
      { role: 'editMenu' },
      {
        label: 'Window',
        submenu: [
          { role: 'minimize' },
          { role: 'zoom' },
          { type: 'separator' },
          { role: 'front' }
        ]
      }
    ]
    Menu.setApplicationMenu(Menu.buildFromTemplate(template))
    return
  }

  // Win/Linux: content flush to top; no File/Edit shell menu.
  Menu.setApplicationMenu(null)
}

// Let the OS paste directly into the focused control, including password fields.
// Custom context menus that prevent the DOM event keep their existing behavior.
export function installTextMenu(win: BrowserWindow): void {
  win.webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable) return
    const { canCut, canCopy, canPaste, canSelectAll } = params.editFlags
    const zh = app.getLocale().toLowerCase().startsWith('zh')
    Menu.buildFromTemplate([
      { role: 'cut', label: zh ? '剪切' : 'Cut', enabled: canCut },
      { role: 'copy', label: zh ? '复制' : 'Copy', enabled: canCopy },
      { role: 'paste', label: zh ? '粘贴' : 'Paste', enabled: canPaste },
      { type: 'separator' },
      { role: 'selectAll', label: zh ? '全选' : 'Select All', enabled: canSelectAll }
    ]).popup({ window: win })
  })
}

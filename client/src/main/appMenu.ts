import { app, Menu, type MenuItemConstructorOptions } from 'electron'

/**
 * TradingView-style application menu:
 * - macOS: slim OS menu bar (App / Edit / Window) — no business items.
 * - Windows/Linux: no application menu (frameless + in-app chrome).
 */
export function installAppMenu(): void {
  if (process.platform === 'darwin') {
    const name = app.name || 'HiveLogic'
    const template: MenuItemConstructorOptions[] = [
      {
        label: name,
        submenu: [
          { role: 'about' },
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
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'pasteAndMatchStyle' },
          { role: 'delete' },
          { role: 'selectAll' }
        ]
      },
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

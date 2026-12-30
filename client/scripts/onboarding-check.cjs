const assert = require('node:assert/strict')

module.exports = async (win, area) => {
  const run = (step, name) => win.webContents.executeJavaScript(
    'window.checkOnboarding(' + JSON.stringify(step) + ',' + JSON.stringify(name) + ')')
  await run('start', '')
  for (const [height, name] of [[760, 'long_shadow.py'], [990, 'zz_shadow.py']]) {
    win.setBounds({ ...area, width: Math.min(area.width, 1380), height: Math.min(area.height, height) })
    const { x, y } = await run('extract', name)
    assert.ok(x > 0 && y > 0)
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) {
      win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
    }
    console.log('Onboarding', height, name, x, y, await run('verify', name))
  }
  await win.webContents.executeJavaScript('window.api.pythonStop()')
}

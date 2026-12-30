const assert = require('node:assert/strict')

module.exports = async (win, area) => {
  const run = (step, name) => win.webContents.executeJavaScript(
    'window.checkOnboarding(' + JSON.stringify(step) + ',' + JSON.stringify(name) + ')')
  await run('start', '')
  // Use the same installed lesson and crowded layout as the extraction test.
  const ui = async fn => win.webContents.executeJavaScript('(' + fn.toString() + ')()')
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const key = async keyCode => {
    for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode })
    await pause(160)
  }
  await ui(() => [...document.querySelectorAll('div.book')].find(b =>
    b.innerText.includes('第三册')).querySelector('button').click())
  for (let i = 0; i < 80 && !await ui(() => document.querySelector('.learning .focus-toggle') != null); i++) {
    await pause(50)
  }
  await ui(() => document.querySelector('.learning .focus-toggle').click())
  await pause(250)
  const snapshot = async name => {
    const fs = require('node:fs')
    fs.mkdirSync('release', { recursive: true })
    fs.writeFileSync('release/reader-' + name + '.png', (await win.webContents.capturePage()).toPNG())
  }
  await snapshot('focus')
  assert.ok(await ui(() => {
    const page = document.querySelector('.learning.focused')
    const y = innerHeight / 2
    return page?.clientWidth >= innerWidth - 2 && [10, innerWidth - 10].every(x =>
      page.contains(document.elementFromPoint(x, y)))
  }), 'focus must cover both sidebars')
  await ui(() => document.querySelector('.focused figure .expand').click())
  await pause(250)
  await snapshot('chart')
  assert.ok(await ui(() => {
    const modal = document.querySelector('dialog:modal')
    return modal?.contains(document.activeElement) && modal.querySelector('.plot')?.clientHeight > innerHeight / 2
  }), 'large chart and modal focus')
  await key('Tab')
  assert.ok(await ui(() => !!document.activeElement.closest('dialog:modal')), 'Tab stays inside chart')
  const scale = win.webContents.getZoomFactor()
  win.webContents.setZoomFactor(scale * 1.25)
  await pause(200)
  assert.ok(await ui(() => {
    const modal = document.querySelector('dialog:modal')
    return modal.clientWidth <= innerWidth && modal.scrollWidth <= modal.clientWidth + 1 &&
      modal.querySelector('.plot').clientWidth > innerWidth / 2
  }), 'scaled chart fits')
  win.webContents.setZoomFactor(scale)
  await pause(200)
  await key('Escape')
  assert.ok(await ui(() => !document.querySelector('dialog:modal') &&
    document.activeElement.matches('.focused .expand')), 'Esc restores focus to enlarged chart button')
  await key('Escape')
  assert.ok(await ui(() => !document.querySelector('.learning.focused')), 'Esc exits reading')
  await ui(() => { document.querySelector('.tools').closest('.learning').style.width = '420px' })
  await pause(160)
  await ui(() => document.querySelector('.learning .tools button').click())
  await pause(160)
  assert.ok(await ui(() => document.activeElement.matches('nav.drawer [aria-current]')), 'narrow drawer focus')
  await key('Escape')
  assert.ok(await ui(() => {
    const page = document.querySelector('.tools').closest('.learning')
    page.style.width = ''
    return !page.querySelector('nav.drawer') && document.activeElement === page.querySelector('.tools button')
  }), 'drawer closes and returns focus')
  for (const [height, name] of [[760, 'long_shadow.py'], [990, 'zz_shadow.py']]) {
    win.setBounds({ ...area, width: Math.min(area.width, 1380), height: Math.min(area.height, height) })
    const { x, y } = await run('extract', name)
    assert.ok(x > 0 && y > 0)
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) {
      win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
    }
    console.log('Onboarding', height, name, x, y, await run('verify', name))
  }
  await run('drawing')
  const coords = () => ui(() => {
    const r = document.querySelector('dialog:modal .plot').getBoundingClientRect()
    return window.b04.map(p => ({ x: Math.round(r.left + p.x), y: Math.round(r.top + p.y) }))
  })
  await pause(220)
  const [a, mid, b] = await coords()
  for (const p of [a, b]) {
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) {
      win.webContents.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 })
    }
    await pause(100)
  }
  const anchors = () => ui(() => document.querySelector('dialog:modal .readout').textContent)
  assert.match(await anchors(), /02:00:00 UTC · 低 100 → .*06:00:00 UTC · 低 104/)
  assert.match(await ui(() => document.querySelector('dialog:modal .ohlc').textContent), /06:00 UTC.*低 104/)
  await snapshot('drawing')
  for (const zoom of [scale, scale * 1.25]) {
    win.webContents.setZoomFactor(zoom)
    await pause(220)
    const point = zoom === scale ? mid : (await coords())[1]
    const image = await win.webContents.capturePage()
    const { width, height } = image.getSize()
    const [w, h] = await ui(() => [innerWidth, innerHeight])
    const pixels = image.toBitmap()
    const x = Math.round(point.x * width / w)
    const y = Math.round(point.y * height / h)
    const tolerance = Math.ceil(2 * height / h)
    assert.ok(Array.from({ length: 2 * tolerance + 1 }, (_, i) => {
      const offset = ((y + i - tolerance) * width + x) * 4
      return pixels[offset] > 225 && pixels[offset + 1] > 175 && pixels[offset + 2] < 165
    }).some(Boolean), 'ray must cross the 04:00 price 102 within 2 CSS pixels at zoom ' + zoom)
    assert.match(await anchors(), /低 100 → .*低 104/)
  }
  win.webContents.setZoomFactor(scale)
  await key('Escape')
  await ui(() => document.querySelector('.focused .expand').click())
  await pause(180)
  assert.match(await anchors(), /低 100 → .*低 104/)
  await key('Escape')
  await ui(() => document.querySelector('.focused .reading article > footer button:last-child').click())
  const freshExercise = async title => {
    for (let i = 0; i < 100; i++) {
      const state = await ui(() => ({
        title: document.querySelector('.focused article h1')?.innerText,
        toggles: [...document.querySelectorAll('.focused .drawing .toggle:enabled')].map(b => b.innerText.trim())
      }))
      if (state.title === title && state.toggles.length) {
        assert.ok(state.toggles.every(t => t === '作图 · 0'), 'new chapter inherited unrelated drawing state')
        return
      }
      await pause(50)
    }
    throw Error('Missing exercise ' + title)
  }
  await freshExercise('突破、回踩与极性转换')
  console.log('B04 ray position, enlargement and scaling OK')
  await ui(() => [...document.querySelectorAll('.focused nav button')].find(b => b.innerText.startsWith('11 ·')).click())
  await freshExercise('颈线的画法与确认')
  await ui(() => {
    const f = document.querySelector('.focused .drawing').closest('figure')
    f.querySelector('.toggle').click()
    f.scrollIntoView({ block: 'center' })
  })
  await pause(180)
  const arrow = await ui(() => {
    const rect = document.querySelector('.focused [aria-label="线条工具"]').getBoundingClientRect()
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
  })
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) {
    win.webContents.sendInputEvent({ type, ...arrow, button: 'left', clickCount: 1 })
  }
  await pause(150)
  assert.equal(await ui(() => document.querySelectorAll('.focused .choices button').length), 4)
  await snapshot('neckline-tools')
  await key('Down')
  assert.equal(await ui(() => document.activeElement.innerText), '射线', 'move to ray in line menu')
  await key('Space')
  assert.ok(await ui(() => !!document.querySelector('.focused [aria-label="射线"][aria-pressed=true]')), 'activate ray')
  console.log('B11 drawing rail, line menu and keyboard selection OK')
  await win.webContents.executeJavaScript('window.api.pythonStop()')
}

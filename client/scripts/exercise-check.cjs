const { readFileSync, readdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')

// Two separate Electron processes share a disposable workspace. The first
// closes the native window while an undo is still debounced.
module.exports = async (win, phase, workspace) => {
  const run = fn => win.webContents.executeJavaScript(`(${fn.toString()})()`)
    .catch(e => { throw Error(`${fn}: ${e.message}`) })
  const wait = async fn => {
    for (let i = 0; i < 150; i++) {
      const value = await run(fn)
      if (value) return value
      await new Promise(done => setTimeout(done, 40))
    }
    throw Error('练习验收超时 ' + fn + ' · ' + await run(() => document.body.innerText.slice(0, 500)))
  }
  const records = join(workspace, '.hivelogic', 'learning', 'exercises')
  const recordPath = () => {
    const files = readdirSync(records, { recursive: true }).filter(f => f.endsWith('question.json'))
    assert.equal(files.length, 1)
    return join(records, files[0])
  }
  const record = () => JSON.parse(readFileSync(recordPath(), 'utf8'))
  const count = () => wait(() => {
    if (document.querySelector('.focused article h1')?.innerText !== '趋势线和通道') return
    const toggle = document.querySelector('.focused .drawing .toggle:enabled')
    return toggle && toggle.innerText.split('· ')[1]
  })
  await wait(() => !!document.querySelector('button[title="新标签页"]'))
  await run(() => window.openExerciseBook())
  await wait(() => !!document.querySelector('.learning:not([hidden]) .focus-toggle'))
  await run(() => document.querySelector('.learning .focus-toggle').click())
  await wait(() => !!document.querySelector('.focused nav button'))
  const chapter = () => [...document.querySelectorAll('.focused nav button')].find(b => b.innerText.startsWith('4 ·')).click()
  if (phase === 'reopen') {
    assert.equal(await count(), '2')
    const saved = record()
    assert.equal(saved.revision, 3)
    assert.deepEqual(saved.drawings.map(d => d.kind), ['horizontal', 'horizontal'])
    assert.equal(saved.drawings[0].id === saved.drawings[1].id, false)
    await run(() => document.querySelector('.focused .drawing .toggle').click())
    await wait(() => !!document.querySelector('.focused button[aria-label="撤销"]:disabled'))
    console.log('Reopened: both drawings restored with distinct IDs; no undo history')
    // Simulate another window committing after this reader took its snapshot.
    writeFileSync(recordPath(), JSON.stringify({ ...saved, revision: 4 }))
    await run(() => document.querySelector('.focused [aria-label="清除本图"]').click())
    await run(() => document.querySelector('.focused .drawing [role=alertdialog] button:last-child').click())
    await wait(() => document.querySelector('.focused .drawing [role=alert]')?.innerText.includes('其他窗口'))
    await run(() => {
      window.alert = path => { window.draftMessage = path }
      window.confirm = () => false
      document.querySelector('.focused article > footer button:last-child').click()
    })
    await wait(() => !!document.querySelector('.focused .reading:not([inert]) .drawing [role=alert]'))
    assert.equal(await count(), '0')
    assert.equal(record().drawings.length, 2)
    await run(() => [...document.querySelectorAll('.focused .drawing button')].find(b => b.innerText === '另存草稿').click())
    await wait(() => window.draftMessage?.includes('.draft-'))
    const draft = readdirSync(records, { recursive: true }).find(file => file.includes('.draft-'))
    assert.deepEqual(JSON.parse(readFileSync(join(records, draft))).drawings, [])
    await run(() => {
      window.confirm = () => true
      document.querySelector('.focused .drawing [role=alert] button:last-child').click()
    })
    await wait(() => document.querySelector('.focused .drawing .toggle:enabled')?.innerText.includes('· 2'))
    assert.equal(record().revision, 4)
    await require('./stage-check.cjs')(win, run, wait, record, workspace)
    console.log('Conflict: prevented stale clear, cancelled navigation, saved draft, reloaded winner')
    return
  }
  await run(chapter)
  assert.equal(await count(), '0')
  async function draw() {
    await run(() => document.querySelector('.focused .drawing .toggle').click())
    await run(() => document.querySelector('.focused button[aria-label="线条工具"]').click())
    await run(() => {
      const button = [...document.querySelectorAll('.focused .choices button')].find(b => b.innerText === '水平线')
      button.click()
      document.querySelector('.focused .plot').scrollIntoView({ block: 'center' })
    })
    await new Promise(done => setTimeout(done, 120))
    const p = await run(() => {
      const r = document.querySelector('.focused .plot').getBoundingClientRect()
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
    })
    for (const type of ['mouseMove','mouseDown','mouseUp']) win.webContents.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 })
    await wait(() => document.querySelector('.focused .drawing [role=status]')?.innerText === '未保存')
  }
  await draw()
  await run(() => document.querySelector('.focused article > footer button:last-child').click())
  await wait(() => document.querySelector('.focused article h1')?.innerText.includes('极性转换'))
  assert.equal(record().drawings.length, 1)
  await run(chapter)
  assert.equal(await count(), '1')
  await draw()
  assert.equal(record().revision, 1)
  assert.equal(await run(() => window.closeExerciseBook()), true)
  assert.equal(record().revision, 2)
  await run(() => window.openExerciseBook())
  await wait(() => !!document.querySelector('.learning .focus-toggle'))
  await run(() => document.querySelector('.learning .focus-toggle').click())
  assert.equal(await count(), '2')
  await run(() => document.querySelector('.focused .drawing .toggle').click())
  await run(() => document.querySelector('.focused [aria-label="清除本图"]').click())
  await run(() => document.querySelector('.focused .drawing [role=alertdialog] button:last-child').click())
  await run(() => document.querySelector('.focused [aria-label="撤销"]').click())
  assert.equal(record().revision, 2)
  console.log('Chapter and tab switch saved; closing with pending undo')
}

const { renameSync } = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')

// Run in the reopened disposable workspace after the competing editor is resolved.
module.exports = async (win, run, wait, record, workspace) => {
  await run(() => {
    window.trackLessonBars()
    window.clickStage = (label, index = 0) => {
      const button = [...document.querySelectorAll('.focused article button')]
        .filter(b => b.innerText.trim() === label && !b.disabled && b.getClientRects().length)[index]
      if (!button) throw Error('Missing ' + label + ' · ' + document.querySelector('.focused article').innerText.slice(0, 450))
      button.click()
    }
    document.querySelector('.focused .reading').scrollTop = 0
    ;[...document.querySelectorAll('.focused header button')].find(b => b.innerText === '重载本章').click()
  })
  await wait(() => window.lessonLengths.includes(9) && !!document.querySelector('.focused .drawing .toggle:enabled'))
  assert.deepEqual(await run(() => window.lessonLengths), [9])
  const debug = win.webContents.debugger
  debug.attach('1.3')
  try {
    const tree = await debug.sendCommand('Accessibility.getFullAXTree')
    const names = tree.nodes.map(n => n.name?.value).join(' ')
    assert.match(names, /查看参考/)
    assert.doesNotMatch(names, /白点是收盘|通道核对|第三次接触|12 时线/)
  } finally { debug.detach() }
  await run(() => {
    document.querySelector('.focused .drawing .toggle').click()
    document.querySelector('.focused .plot').scrollIntoView({ block: 'center' })
  })
  await run(() => document.querySelector('.focused [aria-label="线条工具"]').click())
  await run(() => window.clickStage('射线'))
  await new Promise(done => setTimeout(done, 250))
  const points = await run(() => {
    const r = document.querySelector('.focused .plot').getBoundingClientRect()
    return [0.38, 0.58].map(f => ({ x: Math.round(r.left + r.width * f), y: Math.round(r.top + r.height * (1 - f)) }))
  })
  for (const p of points) for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) {
    win.webContents.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 })
  }
  await wait(() => document.querySelector('.focused .drawing .toggle').innerText.includes('· 3'))
  const resource = join(workspace, 'courses', 'price-structure', 'answers', 'support.json')
  renameSync(resource, resource + '.off')
  try {
    await run(() => window.clickStage('查看参考'))
    await wait(() => !!document.querySelector('.focused .compare [role=alert]'))
    assert.equal(await run(() => document.querySelectorAll('.focused .values').length), 0)
  } finally { renameSync(resource + '.off', resource) }
  const frozen = record().firstAttempt
  await run(() => window.clickStage('查看参考'))
  await wait(() => document.querySelector('.focused .values')?.innerText.includes('差值'))
  assert.deepEqual(record().firstAttempt, frozen)
  assert.equal(record().firstAttempt.drawings.length, 3)
  await run(() => window.clickStage('原始行情'))
  assert.equal(await run(() => document.querySelector('.focused .drawing').inert), true)
  await run(() => window.clickStage('参考答案'))
  await run(() => window.clickStage('叠加对照'))
  await run(() => document.querySelector('.focused .compare input').click())
  assert.equal(await run(() => document.querySelector('.focused .drawing').inert), true)
  await run(() => window.clickStage('我的作图'))
  await run(() => document.querySelector('.focused [aria-label="撤销"]').click())
  await run(() => { window.clickStage('揭晓下一步'); window.clickStage('揭晓下一步') })
  await wait(() => document.querySelector('.focused .stage-body .toggle:enabled')?.innerText.includes('· 3'))
  assert.deepEqual(await run(() => window.lessonLengths), [9, 11])
  assert.equal(record().drawings.length, 2)
  assert.equal(record().firstAttempt.drawings.length, 3)
  await run(() => window.clickStage('收起下一步'))
  assert.equal(await run(() => [...document.querySelectorAll('.focused .plot')].filter(p => p.clientHeight).length), 1)
  await run(() => [...document.querySelectorAll('.focused header button')].find(b => b.innerText === '重载本章').click())
  await wait(() => window.lessonLengths.at(-1) === 9 && !!document.querySelector('.focused .reset-exercise'))
  assert.equal(await run(() => document.querySelectorAll('.focused .stage-body, .focused .answer-key').length), 0)
  assert.deepEqual(record().firstAttempt, frozen)
  await run(() => window.clickStage('重做整题'))
  await wait(() => document.querySelector('.focused .toggle:enabled')?.innerText.includes('· 0'))
  await run(() => [...document.querySelectorAll('.focused nav button')].find(b => b.innerText.startsWith('11 ·')).click())
  await wait(() => window.lessonLengths.includes(17) && !!document.querySelector('.focused .drawing .toggle:enabled'))
  await run(() => { window.confirm = () => false; window.clickStage('揭晓下一步') })
  assert.equal(await run(() => document.querySelectorAll('.focused .plot').length), 1)
  await run(() => { window.confirm = () => true; window.clickStage('揭晓下一步') })
  await wait(() => !!document.querySelector('.focused .stage-body .toggle:enabled'))
  await run(() => window.clickStage('揭晓下一步'))
  await wait(() => !!document.querySelector('.focused .stage-body .stage-body .toggle:enabled'))
  for (const name of ['甲', '乙', '丙']) {
    await win.webContents.executeJavaScript('window.clickStage("揭晓分支' + name + '")')
    await wait(() => !document.querySelector('.focused .steps button:disabled') && !document.querySelector('.focused .drawing .toggle:disabled'))
  }
  await wait(() => window.lessonLengths.filter(n => n === 21).length === 3)
  assert.deepEqual(await run(() => window.lessonLengths.slice(-6)), [17, 18, 19, 21, 21, 21])
  assert.equal(await run(() => document.querySelectorAll('.focused article [role=alert]').length), 0)
  await run(() => [...document.querySelectorAll('.focused header button')].find(b => b.innerText === '学习中心').click())
  await wait(() => [...document.querySelectorAll('.library [data-chapter="price-structure/neckline"]')]
    .some(b => b.textContent.includes('有练习')))
  assert.equal(await run(() => document.querySelector('.library [data-chapter="price-structure/channel"]').textContent.includes('有练习')), false)
  console.log('Center lists B11 practice and excludes the B04 reset backup')
  console.log('B04 AX, 9/11, comparison, frozen copy, undo and reset OK. B11 blank confirmation, 17/18/19 and three 21-bar branches OK')
}

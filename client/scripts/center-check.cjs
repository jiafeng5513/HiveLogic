const { screen } = require('electron')
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const assert = require('node:assert/strict')

module.exports = async (win, workspace) => {
  const area = screen.getPrimaryDisplay().workArea
  win.unmaximize()
  win.setBounds({ ...area, width: Math.min(area.width, 1380), height: Math.min(area.height, 990) })
  win.show()
  const run = fn => win.webContents.executeJavaScript('(' + fn.toString() + ')()')
  const progress = join(workspace, '.hivelogic', 'learning', 'price-structure.json')
  const read = () => JSON.parse(fs.readFileSync(progress))
  await run(async () => {
    const visible = selector => [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length)
    const wait = async (label, match) => {
      for (let i = 0; i < 150; i++) {
        const result = match()
        if (result) return result
        await new Promise(done => setTimeout(done, 40))
      }
      throw Error(label + ' · ' + document.body.innerText.slice(-950))
    }
    const click = async label => (await wait(label, () => visible('button').find(b => !b.disabled && b.innerText.trim().split('\n')[0] === label))).click()
    const find = async selector => wait(selector, () => visible(selector)[0])
    const center = async n => {
      await wait('progress ' + n, () => visible('.overall b')[0]?.innerText === n + ' / 62 章' &&
        visible('.library header button:enabled').length)
      const page = visible('.library')[0]
      if (page.scrollWidth > page.clientWidth + 1) throw Error('center overflow')
    }
    window.centerTest = { click, find, wait, visible, center }
    ;(await find('button[title="新标签页"]')).click()
    await click('教学')
    await center(31)
    const text = visible('.center')[0].innerText
    for (const name of ['最近阅读', 'vlocal', '内置 v0.1.4', '历史教材', '我的其他教材']) {
      if (!text.includes(name)) throw Error('center missing ' + name + ' · ' + text)
    }
  })
  fs.mkdirSync(resolve('release'), { recursive: true })
  const dest = fs.mkdtempSync(resolve('release/center-'))
  console.log('Center screenshots', dest)
  async function snapshot(name) {
    await new Promise(done => setTimeout(done, 160))
    const rect = await run(() => {
      const r = window.centerTest.visible('.library')[0].getBoundingClientRect()
      return { x: Math.ceil(r.left), y: Math.ceil(r.top), width: Math.floor(r.width), height: Math.floor(r.height) }
    })
    fs.writeFileSync(join(dest, name + '.jpg'), (await win.webContents.capturePage(rect)).toJPEG(86))
  }
  await snapshot('normal')
  await run(async () => {
    const { click, find, visible, wait, center } = window.centerTest
    await click('编程入门')
    await wait('optional', () => visible('.volume .chapter').some(b => b.innerText.includes('选修')))
    await click('选择此册，添加后阅读')
    await wait('explicit selection', () => visible('label.book input:checked').length === 1)
    const page = visible('.learning')[0]
    page.style.width = '390px'
    visible('.library')[0].scrollTop = 0
    await click('头肩专题')
    await wait('five chapters', () => visible('.volume .chapter').length === 5)
    await center(31)
  })
  assert.equal(read().lastReadAt, '2025-01-01T00:00:00Z')
  assert.equal(fs.existsSync(join(workspace, 'courses', 'hivelogic-research')), false)
  await snapshot('narrow')
  await run(async () => {
    const { click, find, visible, wait, center } = window.centerTest
    visible('.learning')[0].style.width = ''
    ;(await find('.resume button')).click()
    await find('.learning > [role=status]')
    await click('加入复习')
    await click('取消复习')
    await click('加入复习')
    await find('.tools button[aria-pressed=true]')
    await click('学习中心')
    await center(31)
    await find('.reviews .chapter')
    ;(await find('.reviews .chapter')).click()
    await click('取消完成')
    await click('学习中心')
    await center(30)
    await click('头肩专题')
    ;(await find('[data-chapter="price-structure/neckline"]')).click()
    await wait('B11', () => visible('article h1')[0]?.innerText.includes('颈线'))
    await click('学习中心')
    await center(30)
    await wait('recent B11', () => visible('.resume strong')[0]?.innerText.includes('颈线'))
    ;(await find('.reviews .chapter')).click()
    await wait('B07', () => visible('article h1')[0]?.innerText.includes('两种周期'))
    await click('学习中心')
    await center(30)
  })
  assert.deepEqual(read().review, ['timeframe'])
  assert.equal(read().chapter, 'timeframe')
  assert.ok(read().visited.includes('neckline'))
  assert.equal(read().completed.length, 6)
  await run(async () => {
    const { click, find, visible, wait, center } = window.centerTest
    await click('头肩专题')
    ;(await find('[data-chapter="hivelogic-research/failure"]')).click()
    await wait('add chapter prompt', () => visible('.library')[0].innerText.includes('添加后打开'))
    await click('添加到工作区')
    await wait('C12', () => visible('article h1')[0]?.innerText.includes('假突破与斜颈线'))
    await click('学习中心')
    await center(30)
    await wait('recent C12', () => visible('.resume strong')[0]?.innerText.includes('假突破与斜颈线'))
    await click('形态研究')
    await find('[data-chapter="candles-reading/harami"]')
    await click('完整学习')
    await wait('three volumes', () => visible('.volume').length === 3)
  })
  assert.equal(read().chapter, 'timeframe')
  assert.equal(JSON.parse(fs.readFileSync(join(workspace, '.hivelogic', 'learning', 'hivelogic-research.json'))).chapter, 'failure')
  console.log('Center OK: 31/62, routes, explicit add, missing section, review, 30/62, B11 and back')
}

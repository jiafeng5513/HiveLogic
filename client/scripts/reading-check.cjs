const { screen } = require('electron')
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const assert = require('node:assert/strict')

module.exports = async (win, book) => {
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.min(area.width, 1380), height = Math.min(area.height, 990)
  win.unmaximize()
  win.setBounds({ x: area.x, y: area.y, width, height })
  win.show()
  fs.mkdirSync(resolve('release'), { recursive: true })
  const dest = fs.mkdtempSync(resolve('release/reading-'))
  console.log('Reading screenshots', dest)
  const { id, chapters } = JSON.parse(fs.readFileSync(join(book, 'course.json')))
  assert.equal(chapters.length, { 'price-structure': 18, 'candles-reading': 24, 'hivelogic-research': 20 }[id])
  const run = (fn, ...args) => win.webContents.executeJavaScript('(' + fn + ')(...' + JSON.stringify(args) + ')')
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  await run(async () => {
    const wait = async find => {
      for (let i = 0; i < 160; i++) {
        const el = find()
        if (el) return el
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      throw Error('Reading timeout: ' + document.body.innerText.slice(0, 380))
    }
    const click = async label => (await wait(() => [...document.querySelectorAll('button')]
      .find(b => b.getClientRects().length && !b.disabled && b.innerText.includes(label)))).click()
    ;(await wait(() => document.querySelector('button[title="新标签页"]'))).click()
    await click('教学')
    await click('预览本地教材')
    await wait(() => document.querySelector('article h1'))
    window.nextReading = async title => {
      await click('下一章')
      await wait(() => document.querySelector('article h1')?.textContent === title)
    }
  })
  let total = 0, totalAnswers = 0
  for (const [index, chapter] of chapters.entries()) {
    if (index) await run(title => window.nextReading(title), chapter.title)
    const key = String(index + 1).padStart(2, '0')
    const md = fs.readFileSync(join(book, chapter.file), 'utf8')
    const count = md.match(/hivelogic-(chart|reveal)/g).length
    const answers = md.match(/hivelogic-answer/g).length
    const examples = [...md.matchAll(/\(\.\.\/examples\/([\w-]+\.py)\)/g)]
      .map(match => fs.readFileSync(join(book, 'examples', match[1]), 'utf8').replace(/\r\n/g, '\n').trim())
    total += count
    totalAnswers += answers
    if (id === 'price-structure' && chapter.id === 'channel') {
      await run(async () => {
        const frames = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
        const reader = document.querySelector('.reading')
        const focus = document.querySelector('.focus-toggle')
        focus.click()
        await frames()
        const figure = reader.querySelector('figure')
        figure.scrollIntoView({ block: 'center' })
        await frames()
        const top = reader.scrollTop
        const canvas = figure.querySelector('canvas')
        const expand = figure.querySelector('.expand')
        expand.click()
        await frames()
        const dialog = reader.querySelector('dialog:modal')
        if (!canvas || dialog?.querySelector('canvas') !== canvas || !dialog.innerText.includes('08:00') ||
            !dialog.querySelector('.context')?.innerText.includes('10 时')) throw Error('B04 question lost')
        if (reader.querySelector('details[open]')) throw Error('B04 revealed early')
        expand.click()
        await frames()
        if (Math.abs(reader.scrollTop - top) > 2 || document.activeElement !== expand) throw Error('B04 return')
        focus.click()
        await frames()
      })
      console.log('B04 focus, question, chart identity, cutoff and return OK')
    }
    if (md.includes('<!-- reveal ')) {
      await run(async () => {
        const confirm = window.confirm
        window.confirm = () => true
        try {
          const article = document.querySelector('article')
          if (article.querySelector('img, .answer-key, .stage-body, details.answer:not(:has(pre))')) throw Error('early solution')
          const next = () => [...document.querySelectorAll('article .reveal-step:not(.reset-exercise)')]
            .find(b => b.getAttribute('aria-expanded') === 'false')
          for (let i = 0; i < 500 && next(); i++) {
            if (!next().disabled) next().click()
            await new Promise(done => setTimeout(done, 40))
            const alert = document.querySelector('article [role=alert]')
            if (alert) throw Error(alert.innerText)
          }
          if (next()) throw Error('Staged preview timeout')
          const refs = [...article.querySelectorAll('.compare button')].filter(b => b.innerText === '查看参考')
          if (!refs.length) throw Error('No reference buttons')
          for (const button of refs) button.click()
          for (let i = 0; i < 150 && article.querySelectorAll('.answer-key').length !== refs.length; i++) {
            await new Promise(done => setTimeout(done, 40))
          }
          if (article.querySelectorAll('.answer-key').length !== refs.length) {
            throw Error('Missing reference: ' + article.querySelector('[role=alert]')?.innerText)
          }
        } finally { window.confirm = confirm }
      })
    }
    const controls = await run(title => {
      if (document.querySelector('article h1')?.textContent !== title) throw Error('Wrong chapter ' + title)
      const items = [...document.querySelectorAll('article details.answer')]
      if (items.some(d => d.open)) throw Error('Unexpected open answer')
      for (const item of items) item.querySelector('summary').click()
      const titles = [...document.querySelectorAll('article figcaption strong')].map(el => el.textContent)
      if (new Set(titles).size !== titles.length) throw Error('Duplicate chart title in ' + title)
      return [items.filter(d => d.open && !d.querySelector('figure, pre')).length,
        items.filter(d => d.open && d.querySelector('pre')).map(d => d.querySelector('pre').textContent.trim())]
    }, chapter.title)
    assert.deepEqual(controls, [answers, examples], key)
    for (const narrow of [false, true]) {
      await run(n => {
        const container = document.querySelector('.learning')
        container.style.width = n ? '420px' : ''
        document.querySelector('.reading').scrollTop = 0
      }, narrow)
      await pause(180)
      const stats = await run(async () => {
        const article = document.querySelector('article')
        await Promise.all([...article.querySelectorAll('img')].map(img => img.decode()))
        const page = article.parentElement
        const plots = [...article.querySelectorAll('.plot')]
        for (const pre of article.querySelectorAll('pre')) {
          if (pre.scrollWidth <= pre.clientWidth + 1) continue
          pre.scrollLeft = pre.scrollWidth
          // Scroll offsets are fractional on scaled displays. The right padding is 12 CSS pixels.
          if (!['auto', 'scroll'].includes(getComputedStyle(pre).overflowX) ||
            pre.scrollLeft + pre.clientWidth < pre.scrollWidth - 2) throw Error('Clipped code')
          pre.scrollLeft = 0
        }
        const rect = page.getBoundingClientRect()
        return {
          images: [...article.querySelectorAll('img')].filter(img => img.clientWidth && img.naturalWidth).length,
          count: plots.filter(p => p.querySelector('canvas')?.width && p.clientHeight > 0).length,
          errors: [...article.querySelectorAll('[role=alert]')].map(n => n.innerText),
          overflow: [page, article, ...article.querySelectorAll('figure,summary,.ohlc,.compare,td,th,footer')]
            .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.innerText.slice(0, 30)),
          x: Math.ceil(rect.x), y: Math.ceil(rect.y), width: Math.floor(rect.width), height: Math.floor(rect.height)
        }
      })
      assert.equal(stats.images, md.match(/^!\[/gm)?.length ?? 0, key)
      assert.equal(stats.count, count, key + JSON.stringify(stats))
      assert.deepEqual(stats.errors, [])
      assert.deepEqual(stats.overflow, [], key + ' overflow ' + stats.overflow)
      const { x, y, width, height } = stats
      if (narrow) assert.ok(width <= 430)
      for (let i = 0; i < 50; i++) {
        const end = await run(offset => {
          const page = document.querySelector('.reading')
          page.scrollTop = offset
          return page.scrollTop + page.clientHeight >= page.scrollHeight - 1
        }, i * (height - 65))
        await pause(85)
        const image = await win.webContents.capturePage({ x, y, width, height })
        assert.ok(!image.isEmpty())
        fs.writeFileSync(join(dest, key + (narrow ? 'n' : 'w') + i + '.jpg'), image.toJPEG(88))
        if (end) break
        assert.ok(i < 49, key + " did not reach footer")
      }
    }
    await run(() => { document.querySelector('.learning').style.width = '' })
    console.log(key, chapter.title, count, answers)
  }
  console.log('Reading OK', { chapters: chapters.length, charts: total, answers: totalAnswers })
}

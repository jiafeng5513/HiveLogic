// Fresh profile and temporary courses. Default: compiled app, no Python.
// --workbench uses the local SDK and a test-only renderer with store access.
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const fs = require('node:fs')
const assert = require('node:assert/strict')
if (!process.versions.electron) {
  process.env.HL_TEST_NODE = process.execPath
  const root = fs.mkdtempSync(join(tmpdir(), 'hive-learning-'))
  try {
    if (process.argv.includes('--desktop')) {
      const child = require('node:child_process').spawnSync(require('electron'), [__filename, root, 'desktop'],
        { stdio: 'inherit' })
      assert.equal(child.status, 0, 'desktop')
      return
    }
    const onboarding = process.argv.includes('--onboarding')
    const exercises = process.argv.includes('--exercises')
    const lab = onboarding || process.argv.includes('--research-workbench')
    const workbench = lab || process.argv.includes('--workbench')
    if (workbench || exercises) {
      const build = require('node:child_process').spawnSync(process.execPath,
        ['scripts/build-learning-probe.mjs', root], { stdio: 'inherit' })
      assert.equal(build.status, 0, 'build test renderer')
    }
    const reading = process.argv.includes('--research') ? 'research' : process.argv.includes('--structure') ? 'structure' : process.argv.includes('--reading') ? 'reading' : null
    for (const phase of process.argv.includes('--center') ? ['center'] : exercises ? ['practice', 'reopen'] : reading ? [reading] : onboarding ? ['onboarding'] : lab ? ['lab'] : process.argv.includes('--providers') ? ['workbench','provider-reopen'] : workbench ? ['workbench'] : ['read', 'resume']) {
      const child = require('node:child_process').spawnSync(require('electron'), [__filename, root, phase, ...process.argv.filter(arg => ['--breakout', '--pine', '--application', '--mcp', '--codex', '--cutoff', '--tools', '--context', '--lab', '--providers', '--stability'].includes(arg))],
        { stdio: 'inherit', timeout: process.argv.includes('--codex') ? 610000 : reading || lab || process.argv.includes('--stability') ? 240000 : 45000 })
      assert.equal(child.status, 0, phase)
      assert.ok(fs.existsSync(join(root, phase + '.passed')), phase + ' did not finish')
    }
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }) }
  return
}

const { app, session, dialog, shell } = require('electron')
const [, , root, phaseName] = process.argv
const recheck = phaseName === 'provider-reopen'
const phase = recheck ? 'workbench' : phaseName
const workspace = join(root, 'workspace')
const otherWorkspace = join(root, 'other-workspace')
const visual = ['center', 'reading', 'structure', 'research'].includes(phase)
const exercises = ['practice', 'reopen'].includes(phase)
const onboarding = phase === 'onboarding'
const lab = onboarding || phase === 'lab'
const id = lab || phase === 'research' ? 'hivelogic-research' : exercises || phase === 'structure' ? 'price-structure' : phase === 'reading' ? 'candles-reading' : 'candlestick-basics'
const experiments = [
  ['long_shadow.py', '让计算机寻找长下影线'], ['shadow_range.py', '同一种外形，两种定义'],
  ['shadow_context.py', '给形态补上趋势'], ['engulf.py', '吞没形态'], ['midpoint.py', '乌云盖顶与刺透形态'],
  ['doji.py', '十字线'], ['stars.py', '早晨之星与黄昏之星'], ['toolbox.py', '我的形态工具箱'],
  ['levels.py', '前期高低点'], ['average.py', '趋势与均线'], ['volume.py', '成交量'],
  ['filters.py', '条件组合'], ['failure.py', '假突破与失效'],
  ['events.py', '检验一个问题'], ['sweep.py', '参数实验'], ['split.py', '样本外复查'],
  ['signals.py', '从指标到策略'], ['audit.py', '第一次独立研究']
]
const book = join(root, 'courses', id)
const copy = join(workspace, 'courses', id)
const profile = join(root, 'profile')
for (const path of [workspace, otherWorkspace, profile, join(root, 'client')]) fs.mkdirSync(path, { recursive: true })
if (!recheck && phase !== 'resume' && phase !== 'reopen') {
  for (const dir of [workspace, otherWorkspace]) {
    fs.mkdirSync(join(dir, '.hivelogic'))
    for (const name of ['local.json', 'workspace.json']) fs.writeFileSync(join(dir, '.hivelogic', name), '{}')
  }
  fs.cpSync(resolve('../courses', id), book, { recursive: true })
  if (exercises) fs.cpSync(book, copy, { recursive: true })
  const extra = join(root, 'courses', 'second')
  fs.mkdirSync(extra)
  fs.writeFileSync(join(extra, 'course.json'), JSON.stringify({
    id: 'second', title: '另一本教材', version: '1', chapters: [{ id: 'start', title: '开篇', file: 'start.md' }]
  }))
  fs.writeFileSync(join(extra, 'start.md'), '# 另一章')
}
if (phase === 'center') {
  const progress = join(workspace, '.hivelogic', 'learning')
  fs.mkdirSync(progress, { recursive: true })
  for (const [name, n] of [['candles-reading', 24], ['price-structure', 7], ['candlestick-basics', 20], ['hivelogic-research', 0]]) {
    const dir = join(root, 'courses', name)
    if (name !== id) fs.cpSync(resolve('../courses', name), dir, { recursive: true })
    if (!n) continue
    const target = join(workspace, 'courses', name)
    fs.cpSync(dir, target, { recursive: true })
    const manifest = JSON.parse(fs.readFileSync(join(target, 'course.json')))
    const completed = manifest.chapters.slice(0, n).map(ch => ch.id)
    const current = name === 'price-structure'
    if (current) fs.writeFileSync(join(target, 'course.json'), JSON.stringify({ ...manifest, version: 'local' }))
    fs.writeFileSync(join(progress, name + '.json'), JSON.stringify({
      completed, chapter: completed[n - 1], section: current ? '已改名的小节' : '',
      lastReadAt: current ? '2025-01-01T00:00:00Z' : undefined
    }))
  }
  fs.cpSync(join(root, 'courses', 'second'), join(workspace, 'courses', 'second'), { recursive: true })
}
app.setPath('userData', profile)
app.setAppPath(join(root, 'client'))
process.env.HIVELOGIC_WORKSPACE = workspace
process.env.HIVELOGIC_SDK_ROOT = root
fs.writeFileSync(join(root, 'pyproject.toml'), '')
delete process.env.HIVELOGIC_PYTHON
delete process.env.ELECTRON_RENDERER_URL
if (process.argv.includes('--providers')) {
  process.env.ELECTRON_RENDERER_URL = require('node:url').pathToFileURL(join(root,'renderer','index.html')).href
  const local = require('./provider-fixture.cjs')
  const original = global.fetch
  global.fetch = (url, init) => {
    if (!String(url).startsWith('https:')) return original(url,init)
    if (recheck && init.headers.Authorization !== 'Bearer restart-fixture') throw Error('credential mismatch')
    return local(url,init)
  }
}
if (lab || phase === 'workbench') {
  process.env.HIVELOGIC_SDK_ROOT = resolve('../sdk')
  process.env.HIVELOGIC_PYTHON_PORT = String(40000 + process.pid % 20000)
  for (const file of ['strategies/breakout.py', 'library/__init__.py', 'library/patterns.py']) {
    fs.cpSync(resolve('../workspace', file), join(workspace, file))
  }
  if (process.argv.includes('--tools')) {
    fs.writeFileSync(join(workspace, '.hivelogic/local.json'), JSON.stringify({ enabledIndicators: ['indicators/demo.py'] }))
  }
  if (process.argv.includes('--pine')) {
    for (const file of ['s1_stochastic.py', 's1_vegas.py']) {
      fs.copyFileSync(resolve('../workspace/strategies', file), join(workspace, 'strategies', file))
    }
  }
  fs.cpSync(book, copy, { recursive: true })
  if (process.argv.includes('--lab')) {
    fs.mkdirSync(join(workspace, 'indicators'), {recursive:true})
    const source = fs.readFileSync(resolve('../workspace/indicators/demo.py'),'utf8')
    fs.writeFileSync(join(workspace,'indicators/broken.py'), source.replace('average = sma(', 'average = smx('))
  }
  if (onboarding || process.argv.includes('--context') || process.argv.includes('--lab')) {
    // app.getAppPath() is isolated too. Use the same Pyright entry point as development.
    const server = join(root, 'client/node_modules/pyright')
    fs.mkdirSync(server, { recursive: true })
    fs.writeFileSync(join(server, 'langserver.index.js'),
      'require(' + JSON.stringify(require.resolve('pyright/langserver.index.js')) + ')')
  }
  if (onboarding) {
    for (const id of ['candles-reading', 'price-structure', 'candlestick-basics']) {
      fs.cpSync(resolve('../courses', id), join(root, 'courses', id), { recursive: true })
      fs.cpSync(resolve('../courses', id), join(workspace, 'courses', id), { recursive: true })
    }
    fs.cpSync(resolve('../workspace/indicators/vegas.py'), join(workspace, 'indicators/vegas.py'))
    for (let i = 0; i < 24; i++) fs.writeFileSync(join(workspace, 'indicators', 'example_' + i + '.py'), '')
    fs.writeFileSync(join(workspace, '.hivelogic/local.json'), JSON.stringify({ enabledIndicators: ['indicators/vegas.py'] }))
  } else if (lab) {
    fs.cpSync(join(book, 'examples'), join(workspace, 'indicators'), { recursive: true })
    const python = resolve('../sdk/.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
    require('node:child_process').execFileSync(python, [resolve('scripts/research-cases.py'), book, join(root, 'cases.json')])
  } else fs.cpSync(join(book, 'examples', 'long_shadow.py'), join(workspace, 'indicators', 'long_shadow.py'))
  // Exercise the exact chapter 19 listing in this disposable test workspace only.
  const chapter = fs.readFileSync(join(book, 'chapters', 'signals.md'), 'utf8')
  const strategy = chapter.match(/^```python\r?\n([\s\S]*?)^```\r?$/m)
  assert.ok(strategy, 'missing course strategy')
  fs.writeFileSync(join(workspace, 'strategies', 'shadow_hold.py'), strategy[1])
}
app.whenReady().then(() => {
  if (!lab && phase !== 'workbench') session.defaultSession.enableNetworkEmulation({ offline: true })
  session.defaultSession.webRequest.onBeforeRequest((details, done) =>
    done({ cancel: /^(https?|wss?):/.test(details.url) }))
})
if (phase === 'desktop') {
  console.log('Temporary workspace', workspace)
  console.log('Preview file', join(book, 'course.json'))
  require('../out/main/index.js')
  return
}
let cancelled = false
const selections = [otherWorkspace, workspace]
dialog.showOpenDialog = async (owner, options) => {
  if (!options && owner.properties.includes('openDirectory')) return { canceled: false, filePaths: [selections.shift()] }
  assert.equal(owner.webContents.isDestroyed(), false)
  return { canceled: false, filePaths: [join(book, 'course.json')] }
}
dialog.showMessageBox = async (owner, options) => {
  assert.equal(owner.webContents.isDestroyed(), false)
  if (phase === 'resume' && options.detail?.startsWith(copy + '\n')) return { response: 1 }
  cancelled = true
  return { response: 0 }
}
// Exercise confirmation and cleanup without putting test data in the system bin.
shell.trashItem = async path => {
  assert.equal(phase, 'resume')
  assert.equal(path, copy)
  fs.renameSync(path, join(root, 'recycled'))
}
app.on('browser-window-created', (_, win) => {
  if (!visual && !lab && !exercises) win.show = win.focus = () => {}
  if (lab || phase === 'workbench' || exercises) {
    const load = win.loadFile.bind(win)
    win.loadFile = () => load(join(root, 'renderer', 'index.html'))
    win.webContents.on('console-message', ({ level, message }) => {
      if (level >= 3 || message.startsWith('[research]')) console.error(message.slice(0, 300))
    })
  }
  win.webContents.once('did-finish-load', async () => {
    if (!win.webContents.getURL().startsWith('file:')) return
    try {
      if (exercises) {
        const area = require('electron').screen.getPrimaryDisplay().workArea
        win.unmaximize()
        win.setBounds({ ...area, width: Math.min(area.width, 1380), height: Math.min(area.height, 990) })
        win.show()
        await require('./exercise-check.cjs')(win, phase, workspace)
        win.once('closed', () => {
          fs.writeFileSync(join(root, phase + '.passed'), '')
          app.quit()
        })
        if (phase === 'practice') win.close()
        else app.quit()
        return
      }
      if (visual) {
        if (phase === 'center') await require('./center-check.cjs')(win, workspace)
        else await require('./reading-check.cjs')(win, book)
        fs.writeFileSync(join(root, phase + '.passed'), '')
        win.destroy()
        app.quit()
        return
      }
      if (lab || phase === 'workbench') {
        if (lab) {
          const area = require('electron').screen.getPrimaryDisplay().workArea
          win.unmaximize()
          win.setBounds({ ...area, width: Math.min(area.width, 1380), height: Math.min(area.height, 990) })
          win.show()
          if (onboarding) {
            await require('./onboarding-check.cjs')(win, area)
          } else {
            const cases = fs.readFileSync(join(root, 'cases.json'), 'utf8')
            console.log(await win.webContents.executeJavaScript('window.checkResearch(' + cases + ')'))
          }
        } else if (process.argv.includes('--providers')) {
          const js = code => win.webContents.executeJavaScript(code)
          const file = join(profile,'model-connections.json')
          if (!recheck) {
            const { Menu } = require('electron')
            if (process.platform === 'darwin') {
              const items = Menu.getApplicationMenu().items.flatMap(item => item.submenu?.items ?? [])
              assert.ok(items.some(item => item.role === 'paste'), 'macOS must register native paste')
            }
            const popup = Menu.prototype.popup
            let paste
            try {
              Menu.prototype.popup = function() { paste = this.items.find(item => item.role === 'paste') }
              win.webContents.emit('context-menu', {}, {isEditable:false})
              assert.equal(paste, undefined)
              win.webContents.emit('context-menu', {}, {isEditable:true, editFlags:{canPaste:true}})
              assert.ok(paste?.enabled, 'editable field needs paste')
            } finally { Menu.prototype.popup = popup }
            console.log(await js('window.checkProviders()'))
            const state = await js("window.api.models({op:'add',provider:'deepseek',name:'restart',key:'restart-fixture',model:'test-model'})")
            assert.equal(state.error,undefined)
            const id = JSON.stringify(state.connections[0].id)
            const verified = await js("window.api.models({op:'probe',mode:'tools',id:" + id + "})")
            assert.equal(verified.error,undefined)
            const data = fs.readFileSync(file,'utf8')
            if (state.secure) assert.deepEqual(JSON.parse(data).rows[0].check, verified.connections[0].check)
            assert.ok(!data.includes('restart-fixture'))
            assert.equal(JSON.parse(data).rows.length, Number(state.secure))
          } else {
            const state = await js("window.api.models({op:'list'})")
            assert.equal(state.error,undefined)
            assert.equal(state.connections.length,Number(state.secure))
            if (state.secure) {
              const id = JSON.stringify(state.connections[0].id)
              const check = state.connections[0].check
              assert.ok(check?.authenticated && check.answer && check.tools && check.at)
              assert.deepEqual(check, JSON.parse(fs.readFileSync(file,'utf8')).rows[0].check)
              const result = await js("window.api.models({op:'probe',mode:'answer',id:" + id + "})")
              assert.ok(result.connections[0].check?.answer)
              await js("window.api.models({op:'remove',id:" + id + "})")
            }
            const stored = JSON.parse(fs.readFileSync(file,'utf8'))
            assert.deepEqual(stored.rows,[])
            assert.deepEqual(stored.defaults,{})
            console.log('Provider restart and cleanup OK')
          }
        } else if (process.argv.includes('--stability')) {
          await require('./stability.cjs')(win, root)
        } else if (process.argv.includes('--mcp')) {
          await require('./mcp-check.cjs')(win, root, process.argv.includes('--codex'))
        } else if (process.argv.includes('--application')) {
          console.log(await win.webContents.executeJavaScript('window.checkApplication()'))
        } else if (process.argv.includes('--pine')) {
          console.log(await win.webContents.executeJavaScript('window.checkPineSamples()'))
        } else if (process.argv.includes('--breakout')) {
          console.log(await win.webContents.executeJavaScript('window.checkBreakout()'))
        } else console.log(await win.webContents.executeJavaScript('window.checkWorkbench()'))
        if (!lab) assert.ok(!fs.readFileSync(join(workspace, 'indicators', 'demo.py'), 'utf8').includes('unsaved-probe'))
        fs.writeFileSync(join(root, phaseName + '.passed'), '')
        win.destroy()
        app.quit()
        return
      }
      if (process.env.HIVE_CHECK_HOST_OFFLINE === '1') {
        assert.equal(require('electron').net.isOnline(), false, 'host offline')
        assert.equal(await win.webContents.executeJavaScript('navigator.onLine'), false, 'renderer offline')
      }
      await win.webContents.executeJavaScript('(' + exercise.toString() + ')("' + phase + '",' + JSON.stringify(experiments) + ')')
      const record = JSON.parse(fs.readFileSync(join(workspace, '.hivelogic', 'learning', id + '.json')))
      assert.equal(record.chapter, 'hammer')
      for (const [file] of experiments) {
        assert.deepEqual(fs.readFileSync(join(workspace, 'indicators', file)), fs.readFileSync(join(book, 'examples', file)))
      }
      assert.deepEqual(record.completed, ['candle'])
      assert.equal(fs.existsSync(join(copy, 'course.json')), phase === 'read')
      assert.ok(fs.existsSync(join(book, 'course.json')))
      assert.ok(fs.existsSync(join(workspace, 'courses', 'second', 'course.json')))
      if (phase === 'read') assert.ok(cancelled)
      else {
        assert.ok(fs.existsSync(join(root, 'recycled', 'course.json')))
        assert.equal(selections.length, 0)
        assert.ok(!fs.existsSync(join(otherWorkspace, '.hivelogic', 'learning')))
        assert.ok(!fs.existsSync(join(otherWorkspace, 'courses', id)))
      }
      fs.writeFileSync(join(root, phase + '.passed'), '')
      console.log('Full client OK', phase)
      win.destroy()
      app.quit()
    } catch (e) {
      console.error(e.message)
      if (lab || phase === 'workbench') await win.webContents.executeJavaScript('window.api?.pythonStop()').catch(() => {})
      app.exit(1)
    }
  })
})
setTimeout(() => {
  console.error('Learning test timeout', phase)
  app.quit()
}, process.argv.includes('--codex') ? 600000 : visual || lab || process.argv.includes('--stability') ? 225000 : 38000).unref()
require('../out/main/index.js')

async function exercise(phase, experiments) {
  const visible = selector => [...document.querySelectorAll(selector)].filter(x => x.getClientRects().length)
  const button = label => visible('button').find(b => !b.disabled && b.innerText.includes(label))
  const tab = title => visible('[role=tab]').find(el => el.innerText.includes(title))
  async function wait(label, find) {
    for (let i = 0; i < 150; i++) {
      const node = find()
      if (node) return node
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw Error(label + ' ' + document.body.innerText.slice(0, 450))
  }
  const click = async label => (await wait(label, () => button(label))).click()
  await wait('startup', () => visible('button[title="新标签页"]')[0])
  if (phase === 'read') {
    visible('button[title="新标签页"]')[0].click()
    await click('教学')
    await wait('catalogue', () => visible('.library input').length === 2)
    await click('预览本地教材')
    await click('退出预览')
    await wait('list', () => button('刷新'))
    for (const box of visible('.library input')) {
      box.click()
      await Promise.resolve()
    }
    await click('添加到工作区')
    await wait('added', () => visible('.library input:disabled').length === 2 && button('移除副本'))
    await click('移除副本')
    await click('打开教材')
    await click('专注阅读')
    await click('标记本章完成')
    await click('下一章')
    await wait('charts', () => visible('article figure canvas').length >= 4)
    await click('退出专注')
    for (const [file, title] of experiments) {
      await click('下一章')
      await wait(title, () => document.querySelector('article h1')?.textContent === title)
      const source = await wait(file, () => document.querySelector('article details pre')?.closest('details'))
      source.open = true
      await click('提取到个人指标')
      await click('确认复制')
      await wait('copied ' + file, () => document.querySelector('article [role=status]')?.textContent.includes(file))
    }
    if (!visible('.learning nav').length) await click('目录')
    await click('锤子线与上吊线')
    await wait('back to chapter two', () => visible('article figure canvas').length >= 4)
    await click('学习中心')
    const other = await wait('second', () => visible('.book').find(b => b.innerText.includes('另一本教材') && b.querySelector('button')))
    other.querySelector('button').click()
    await wait('second content', () => visible('article h1').some(h => h.innerText.includes('另一章')))
    tab('教学').querySelector('.close').click()
    tab('日本蜡烛图技术基础').click()
    await click('专注阅读')
  } else if (tab('日本蜡烛图技术基础')) tab('日本蜡烛图技术基础').click()
  else {
    visible('button[title="新标签页"]')[0].click()
    await click('教学')
    await click('继续学习')
  }
  const restored = () => button('上一章') && visible('article figure canvas').length >= 4
  await wait('restored', restored)
  if (phase === 'resume') {
    if (button('退出专注')) throw Error('reader focus persisted across restart')
    const switchTo = async name => {
      visible('[aria-label="全局菜单"]')[0].click()
      await click('打开工作区…')
      await wait(name, () => visible('[aria-label="全局菜单"]')[0]?.title.split(/[\\/]/).at(-1) === name)
    }
    await switchTo('other-workspace')
    await wait('clear', () => !tab('日本蜡烛图技术基础') && !visible('.reading').length)
    visible('button[title="新标签页"]')[0].click()
    await click('教学')
    await wait('fresh', () => visible('.library input:not(:disabled)').length === 2 && !button('继续学习'))
    await switchTo('workspace')
    await wait('return', () => tab('日本蜡烛图技术基础'))
    tab('日本蜡烛图技术基础').click()
    await wait('return to second chapter', restored)
    await click('学习中心')
    const row = await wait('remove book', () => visible('.book').find(el =>
      el.innerText.includes('日本蜡烛图技术基础') && el.querySelector('button')))
    const remove = [...row.querySelectorAll('button')].find(el => el.innerText === '移除副本')
    remove.click()
    await wait('removed', () => !tab('日本蜡烛图技术基础') && visible('.library input:not(:disabled)').length === 1)
  }
}

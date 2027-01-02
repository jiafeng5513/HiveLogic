const { spawn } = require('node:child_process')
const { join, resolve } = require('node:path')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const assert = require('node:assert/strict')
const { createInterface } = require('node:readline')

module.exports = async (win, root, real) => {
  const js = expr => win.webContents.executeJavaScript(expr)
  const lab = process.argv.includes('--lab')
  const context = process.argv.includes('--context')
  const tools = process.argv.includes('--tools')
  const cutoff = real && process.argv.includes('--cutoff')
  for (const cell of real && !cutoff && !tools && !context && !lab ? [0, 1] : [0]) {
    const profile = lab ? await js('window.prepareLab(' + real + ')') : context ? await js('window.prepareContext(' + real + ')') : tools ? await js('window.prepareTools(' + real + ')') : await js('window.prepareMcp(' + cell + ',' + (real && !cutoff) + ',' + cutoff + ')')
    const cwd = join(root, 'empty-' + cell)
    mkdirSync(cwd)
    const entry = resolve('out/mcp/index.cjs')
    const config = 'mcp_servers.hivelogic={command=' + JSON.stringify(process.env.HL_TEST_NODE) +
      ',args=' + JSON.stringify([entry, '--profile', profile]) + ',required=true}'
    const prompt = lab
      ? '只使用 hivelogic MCP，禁止命令、文件系统、其他工具和页面脚本。用 workspace_read、diagnostics_list 查共享指标错误。只修正函数调用处的拼写，保留空格及原文。用 workspace_patch 先 preview 再 apply 到副本。用 chart_list 找到 BTCUSDT 图格，market_bars 获取已收盘快照。先 indicator_run 运行修复版 length 20，run_get 到成功确认图层。然后验证取消：必须在一次工具编排内连续 await study_run 和 run_cancel，拿到 runId 立刻取消（约 150 毫秒后会完成），再 run_get 确认 cancelled。若已完成可用新请求号再试一次。另起 study_run 用同一快照 period 3，run_get 到成功。每个写操作用不同 requestId。最后 change_revert 按应用后的版本恢复副本。只返回 JSON 对象，字段 typo（原拼写）、sma（末值）、rendered（布尔）、cancelled（确认运行已取消的布尔值）、decisions、fills、equity（字符串）、restored（恢复版本等于原始版本的布尔值）。'
      : context
      ? '只使用 hivelogic MCP 的 study_list、study_query、study_locate、workspace_read、editor_context、diagnostics_list。禁止命令、页面脚本、文件系统或其他工具。用已共享的17条决策的突破策略报告，按价格突破为真查询。找到第一次买入的确认和实际成交，用两次 study_locate 先定位这次 signal，等返回成功再定位同一信号的 fill（测试端分别授予一次定位，每次使用不同请求号）。另查重复买入和末次未成交的状态。对比共享磁盘文件与草稿中的 length 参数默认值，并读取关联诊断，找出未定义的变量。仅输出 JSON 对象，字段 signalMs、fillMs（工具命中毫秒）、repeatStatus、lastStatus（原始英文状态）、disk、draft（数值）、undefinedName（变量名）。'
      : tools
      ? '只用 hivelogic MCP，禁止命令、文件、页面脚本及其他工具。先用 app_context 核对权限。用 chart_open 新开 binance spot ETHUSDT 1h，通过 chart_list 按返回的 tabRef 找到新图并等待 ready。用 market_bars 读已收盘行情，indicator_list 等待 Demo SMA 计算成功，用 indicator_values 读取最后一根已收盘 SMA。用 drawing_apply 在同一批中画一条连接最后两根收盘的线段以及覆盖最后两根最高到最低价的矩形。用 drawing_clear 只清理本任务。所有写操作用不同请求号。最后只输出 JSON 对象，字段 symbol、length（SMA周期）、sma（末值）、removed（本次清除数量）。'
      : cutoff
      ? '仅用 hivelogic MCP 的 app_context、chart_list、market_bars 查看当前活动图格已收盘行情，禁止使用其他工具、命令、文件或定位。最近一次收盘严格高于前三根最高价是什么时候？五根后收盘多少？仅输出 JSON，字段 cell（从0开始）、timeMs（确认根开盘毫秒）、close、priorHigh、laterClose（缺失填null）。'
      : '仅使用 hivelogic MCP 四个工具，禁止其他工具、命令、文件、联网或代码执行。用 app_context 和 chart_list 确认当前活动图格，用 market_bars 读取该格全部已收盘 K 线。找到最近一次收盘严格高于前三根最高价且五根后收盘低于确认收盘的案例，后续不足的跳过。用 chart_locate 一次定位到确认根并核对回读。最终仅输出一个 JSON 对象，字段为 cell（从0开始）、timeMs（确认根开盘毫秒）、close、priorHigh、laterClose（五根后收盘）。'
    const args = real ? ['exec', '--ignore-user-config', '--no-subagents', '--no-read-memories',
      '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '--web-search', 'disabled',
      '--json', '-c', config, prompt] : [resolve(lab ? 'scripts/lab-client.mjs' : context ? 'scripts/context-client.mjs' : tools ? 'scripts/tools-client.mjs' : 'scripts/mcp-client.mjs'), entry, profile]
    const start = Date.now()
    const child = spawn(real ? 'codex' : process.env.HL_TEST_NODE, args,
      { cwd, stdio: ['ignore', 'pipe', 'pipe'], timeout: 260000 })
    const done = new Promise((res, rej) => { child.on('error', rej); child.on('exit', res) })
    const calls = new Set()
    let answer, unexpected = false
    child.stderr.on('data', chunk => {
      const msg = String(chunk).replaceAll(profile, '[profile]').replaceAll(root, '[temp]')
      if (!real || /error|failed|trust|invalid/i.test(msg)) console.error(msg.slice(0, 260))
    })
    for await (const line of createInterface({ input: child.stdout })) {
      if (!real) {
        if (lab && line === 'edit') await js('window.editLab()')
        else if (context && line === 'switch') await js('window.switchReport()')
        else if (context && line === 'external') {
          const path = join(root, 'workspace/indicators/demo.py')
          const text = readFileSync(path, 'utf8')
          assert.ok(!text.includes('unsaved-probe'))
          writeFileSync(path, text + '\n# external edit')
        } else if (line === 'grant') await js('window.grantMcp()')
        else if (tools && line === 'fail-demo') {
          const file = join(root, 'workspace', 'indicators', 'demo.py')
          writeFileSync(file, readFileSync(file, 'utf8').replace('    average =', '    raise ValueError("controlled probe")\n    average ='))
        } else console.log(line)
        continue
      }
      const event = JSON.parse(line)
      const item = event.item
      if (event.type === 'error' || event.type === 'turn.failed') console.error(event.type, (event.message || event.error?.message || '').slice(0, 240))
      if (event.type !== 'item.completed') continue
      if (item.type === 'agent_message') answer = item.text
      else if (item.type === 'mcp_tool_call' && item.server === 'hivelogic') {
        calls.add(item.tool)
        console.log(item.tool, item.status, Date.now() - start, 'ms')
      } else if (item.type === 'tool_call') {
        // CLI reports tool orchestration separately from the nested MCP calls.
        if (!['exec','functions.exec','tool_search','wait','functions.wait'].includes(item.name ?? item.tool_name ?? item.tool)) unexpected = true
      } else if (!['reasoning','plan_update'].includes(item.type)) {
        console.log('unexpected', item.type)
        unexpected = true
      }
    }
    assert.equal(await done, 0)

    if (lab) assert.equal(readFileSync(join(root,'workspace/indicators/broken.py'),'utf8'),
      readFileSync(resolve('../workspace/indicators/demo.py'),'utf8').replace('average = sma(', 'average = smx('))
    const evidence = await js('window.mcpEvidence()')
    if (real) {
      const expected = lab ? ['workspace_read','diagnostics_list','workspace_patch','chart_list','market_bars','indicator_run','run_get','study_run','run_cancel','change_revert'] : context ? ['study_list','study_query','study_locate','workspace_read','editor_context','diagnostics_list'] : ['app_context', 'chart_list', 'market_bars']
      if (tools) expected.push('chart_open','indicator_list','indicator_values','drawing_apply','drawing_clear')
      else if (!context && !cutoff && !lab) expected.push('chart_locate')
      assert.deepEqual(calls, new Set(expected))
      const result = JSON.parse(answer.replace(/^```(?:json)?\s*|\s*```$/g, ''))
      assert.deepEqual(result, context || tools || lab ? evidence : { cell, timeMs: evidence, close: 110, priorHigh: 101, laterClose: cutoff ? null : 100 })
      console.log('Codex verified', result, Date.now() - start, 'ms')
      assert.equal(unexpected, false)
    } else console.log('MCP desktop OK', evidence)
  }
}

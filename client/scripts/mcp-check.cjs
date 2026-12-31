const { spawn } = require('node:child_process')
const { join, resolve } = require('node:path')
const { mkdirSync } = require('node:fs')
const assert = require('node:assert/strict')
const { createInterface } = require('node:readline')

module.exports = async (win, root, real) => {
  const js = expr => win.webContents.executeJavaScript(expr)
  const cutoff = real && process.argv.includes('--cutoff')
  for (const cell of real && !cutoff ? [0, 1] : [0]) {
    const profile = await js('window.prepareMcp(' + cell + ',' + (real && !cutoff) + ',' + cutoff + ')')
    const cwd = join(root, 'empty-' + cell)
    mkdirSync(cwd)
    const entry = resolve('out/mcp/index.cjs')
    const config = 'mcp_servers.hivelogic={command=' + JSON.stringify(process.env.HL_TEST_NODE) +
      ',args=' + JSON.stringify([entry, '--profile', profile]) + ',required=true}'
    const prompt = cutoff
      ? '仅用 hivelogic MCP 的 app_context、chart_list、market_bars 查看当前活动图格已收盘行情，禁止使用其他工具、命令、文件或定位。最近一次收盘严格高于前三根最高价是什么时候？五根后收盘多少？仅输出 JSON，字段 cell（从0开始）、timeMs（确认根开盘毫秒）、close、priorHigh、laterClose（缺失填null）。'
      : '仅使用 hivelogic MCP 四个工具，禁止其他工具、命令、文件、联网或代码执行。用 app_context 和 chart_list 确认当前活动图格，用 market_bars 读取该格全部已收盘 K 线。找到最近一次收盘严格高于前三根最高价且五根后收盘低于确认收盘的案例，后续不足的跳过。用 chart_locate 一次定位到确认根并核对回读。最终仅输出一个 JSON 对象，字段为 cell（从0开始）、timeMs（确认根开盘毫秒）、close、priorHigh、laterClose（五根后收盘）。'
    const args = real ? ['exec', '--ignore-user-config', '--no-subagents', '--no-read-memories',
      '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '--web-search', 'disabled',
      '--json', '-c', config, prompt] : [resolve('scripts/mcp-client.mjs'), entry, profile]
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
        if (line === 'grant') await js('window.grantMcp()')
        else console.log(line)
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

    const evidence = await js('window.mcpEvidence()')
    if (real) {
      const expected = ['app_context', 'chart_list', 'market_bars']
      if (!cutoff) expected.push('chart_locate')
      assert.deepEqual(calls, new Set(expected))
      const result = JSON.parse(answer.replace(/^```(?:json)?\s*|\s*```$/g, ''))
      assert.deepEqual(result, { cell, timeMs: evidence, close: 110, priorHigh: 101, laterClose: cutoff ? null : 100 })
      console.log('Codex verified', result, Date.now() - start, 'ms')
      assert.equal(unexpected, false)
    } else console.log('MCP desktop OK', evidence)
  }
}

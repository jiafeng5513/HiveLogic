import { randomUUID } from 'node:crypto'
import { modelId, services, type Connection, type ModelError } from '../../shared/agent/providers'

export class Fault extends Error {
  constructor(readonly code: ModelError) { super(code) }
}
export interface ChatRequest {
  messages: Record<string, unknown>[]
  tools?: Record<string, unknown>[]
}
type Usage = { input?: number; output?: number }
type Part = { id: string; type: 'function'; function: { name: string; arguments: string } }
const fail = (): never => { throw new Fault('protocol') }
function decode(line: string) {
  try { return JSON.parse(line) }
  catch { return fail() }
}

async function* lines(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) throw new Fault('protocol')
  const decoder = new TextDecoder()
  let rest = '', size = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.length
      if (size > 1024 * 1024) fail()
      const rows = (rest + decoder.decode(chunk.value, { stream: true })).split('\n')
      rest = rows.pop()!
      for (const row of rows) yield row.trim()
    }
    rest += decoder.decode()
    if (rest.trim()) yield rest.trim()
  } finally { await reader.cancel().catch(() => {}) }
}

// No caller-provided URL, redirect, workspace data or credential in error messages.
export class ChatAdapter {
  constructor(private config: Connection, private secret: string, private signal: AbortSignal,
    private send: typeof fetch = fetch) {}

  private async request(body?: ChatRequest) {
    const base = services[this.config.provider].url
    const response = await this.send(base + (body ? '/chat/completions' : '/models'), {
      method: body ? 'POST' : 'GET', signal: this.signal, redirect: 'error',
      headers: { 'User-Agent':'HiveLogic/0.2.0', Authorization: 'Bearer ' + this.secret, 'Content-Type': 'application/json' },
      body: body && JSON.stringify({ messages: body.messages, tools: body.tools,
        model: this.config.model, stream: true })
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      const status = response.status
      const codes: Record<number,ModelError> = { 401:'auth', 402:'quota', 403:'denied', 429:'rate' }
      throw new Fault(codes[status] ?? (status >= 500 ? 'server' : body ? 'model' : 'unsupported'))
    }
    return response
  }

  async discover() {
    let raw = ''
    for await (const line of lines(await this.request())) raw += line + '\n'
    const list = decode(raw)?.data
    if (!Array.isArray(list)) return fail()
    const ids = new Set<string>()
    for (const item of list) {
      const parsed = modelId.safeParse(item?.id)
      if (parsed.success && !parsed.data.includes(this.secret)) ids.add(parsed.data)
      if (ids.size === 256) break
    }
    return [...ids]
  }

  async stream(request: ChatRequest, onText?: (value: string) => void) {
    let content = '', reasoning = '', done = false, finish = ''
    const calls: Part[] = []
    const usage: Usage = {}
    for await (const line of lines(await this.request(request))) {
      if (!line || line.startsWith(':') || line.startsWith('event:')) continue
      if (!line.startsWith('data:')) return fail()
      const data = line.slice(5).trim()
      if (data === '[DONE]') { done = true; break }
      const chunk = decode(data)
      if (!Array.isArray(chunk?.choices) || chunk.error) return fail()
      if (chunk.usage) {
        if (Number.isSafeInteger(chunk.usage.prompt_tokens)) usage.input = chunk.usage.prompt_tokens
        if (Number.isSafeInteger(chunk.usage.completion_tokens)) usage.output = chunk.usage.completion_tokens
      }
      const choice = chunk.choices[0]
      if (!choice) continue
      if (finish || chunk.choices.length !== 1) return fail()
      const delta = choice.delta ?? {}
      if (typeof delta.content === 'string') { content += delta.content; onText?.(delta.content) }
      if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content
      if (delta.tool_calls != null && !Array.isArray(delta.tool_calls)) return fail()
      for (const item of delta.tool_calls ?? []) {
        const i = item?.index
        if (!Number.isInteger(i) || i < 0 || i > calls.length || i >= 16) return fail()
        const call = calls[i] ??= { id:'', type:'function', function:{name:'',arguments:''} }
        call.id += item.id ?? ''
        call.function.name += item.function?.name ?? ''
        call.function.arguments += item.function?.arguments ?? ''
      }
      finish = choice.finish_reason ?? ''
    }
    if (!done || finish !== (calls.length ? 'tool_calls' : 'stop')) return fail()
    for (const c of calls) {
      if (!c.id || !c.function.name) return fail()
      const args = decode(c.function.arguments)
      if (!args || typeof args !== 'object' || Array.isArray(args)) return fail()
    }
    return { content, calls, reasoning, usage }
  }

  async probe(tools: boolean) {
    if (!tools) {
      const content = this.config.provider === 'kimiCode'
        ? 'Python 代码 print("OK") 的输出是什么？只回复输出内容。' : '请只回答 OK'
      const result = await this.stream({ messages:[{role:'user',content}] })
      if (!result.content.trim() || result.calls.length) fail()
      return
    }
    // A synthetic, side-effect-free function. Never dispatch to the workbench.
    const request = {
      messages: [{role:'user',content:'请调试这个 Python 示例：print(connection_check())。调用 connection_check 一次，参数为空对象。只回复输出的验证码。'}],
      tools: [{type:'function',function:{name:'connection_check', description:'读取本次测试验证码',
        parameters:{type:'object',properties:{},additionalProperties:false}}}]
    }
    const first = await this.stream(request)
    const [call] = first.calls
    if (first.calls.length !== 1 || call.function.name !== 'connection_check' ||
        Object.keys(decode(call.function.arguments)).length) fail()
    const code = randomUUID().slice(0,8)
    const result = await this.stream({ messages:[...request.messages,
      { role:'assistant',content:first.content,tool_calls:first.calls,reasoning_content:first.reasoning || undefined },
      { role:'tool',tool_call_id:call.id,content:code }] })
    if (result.calls.length || !result.content.includes(code)) fail()
  }
}

import { z } from 'zod'

// Only these origins can receive credentials. Connection identity is immutable.
export const services = {
  deepseek: { name: 'DeepSeek', region: '官方站点', url: 'https://api.deepseek.com',
    console: 'https://platform.deepseek.com/api_keys', hint: '使用 DeepSeek 开放平台的 API Key，按 API 用量计费。' },
  kimiCode: { name: 'Kimi Code', region: '中国大陆', url: 'https://api.kimi.com/coding/v1',
    console: 'https://www.kimi.com/code/console', hint: '使用 Kimi Code 控制台创建的密钥，仅用于个人交互式编程。请勿填写 Kimi 开放平台密钥。' },
  kimi: { name: 'Kimi 开放平台', region: '中国大陆', url: 'https://api.moonshot.cn/v1',
    console: 'https://platform.moonshot.cn/console/api-keys', hint: '使用 Moonshot 开放平台的 API Key，独立计费。Kimi Code 会员请改选 Kimi Code。' }
}
export const roles = { chat: '通用对话', coding: '交互式编程', tools: '工具任务' }
export const provider = z.enum(['kimi', 'kimiCode', 'deepseek'])
export const role = z.enum(['chat', 'coding', 'tools'])
export const modelId = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/)
const label = z.string().trim().min(1).max(48)
const id = z.uuid()
const key = z.string().trim().regex(/^[!-~]{1,1024}$/)
export const checks = z.strictObject({
  at: z.number(), models: z.array(modelId).max(256), authenticated: z.boolean(),
  answer: z.boolean(), tools: z.boolean()
})
export const connection = z.strictObject({
  id, provider, name: label, model: modelId.or(z.literal('')), enabled: z.boolean(), check: checks.optional()
})
export const action = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('list') }),
  z.strictObject({ op: z.literal('add'), provider, name: z.string().trim().max(48).optional(), key, model: modelId.or(z.literal('')) }),
  z.strictObject({ op: z.literal('rotate'), id, key }),
  z.strictObject({ op: z.literal('model'), id, model: modelId }),
  z.strictObject({ op: z.literal('enable'), id, enabled: z.boolean() }),
  z.strictObject({ op: z.literal('remove'), id }),
  z.strictObject({ op: z.literal('default'), role, id: id.nullable() }),
  z.strictObject({ op: z.literal('probe'), id, mode: z.enum(['discover','answer','tools']) }),
  z.strictObject({ op: z.literal('cancel'), id })
])
export const messages = {
  invalid: '请检查备注、密钥与模型 ID', missing: '连接不可用，请重新查看设置',
  duplicate: '此备注已使用，请更换或留空', storage: '本机凭据读写失败，请检查安全存储或重新绑定',
  busy: '正在测试，请先取消', unverified: '请先验证所需能力', network: '无法连接服务，请检查网络',
  auth: '密钥无效或已过期', denied: '服务拒绝访问，请检查账号权限',
  quota: '可用额度不足', rate: '请求过于频繁，请稍后重试', timeout: '请求超时',
  cancelled: '测试已取消', model: '模型或请求参数不可用，请检查模型 ID 与能力',
  protocol: '响应不完整或不符合预期', server: '服务暂时不可用',
  unsupported: '模型列表不可用，可手动填写模型 ID 并测试回答'
}
export type ModelError = keyof typeof messages
export type Connection = z.infer<typeof connection>
export type Action = z.infer<typeof action>
export type Role = keyof typeof roles
export function supportsRole(service: Connection['provider'], target: Role) {
  return service !== 'kimiCode' || target === 'coding'
}
export type State = {
  secure: boolean
  connections: (Connection & { temporary: boolean })[]
  defaults: Partial<Record<Role,string>>
  error?: ModelError
}
export type ModelSettings = (request: Action) => Promise<State>

export const tools = {
  horizontal: '水平线', segment: '线段', ray: '射线', channel: '平行通道',
  rectangle: '矩形', arrow: '箭头', text: '文字', measure: '测量'
}
export type Tool = keyof typeof tools
export type Anchor = { time: number; price: number; snap?: 'open' | 'high' | 'low' | 'close' }
export type Drawing = { id: string; kind: Tool; points: Anchor[]; text?: string }

export function pointCount(kind: Tool) {
  return kind === 'horizontal' || kind === 'text' ? 1 : kind === 'channel' ? 3 : 2
}

export function safeText(text: string) {
  return typeof text === 'string' && !!text.trim() && text.length <= 200 && !/[<>]|:\/\/|\b(?:javascript|data|file|vbscript):|\bwww\./i.test(text)
}

export function validShape(kind: Tool, points: Anchor[]) {
  if (points.length !== pointCount(kind) || points.some(p => !p || !Number.isFinite(p.price) || !Number.isSafeInteger(p.time))) return false
  const [a, b] = points
  if (!b) return true
  if (kind === 'rectangle') return a.price !== b.price && a.time !== b.time
  if (kind === 'arrow' || kind === 'measure') return a.price !== b.price || a.time !== b.time
  return a.time !== b.time
}

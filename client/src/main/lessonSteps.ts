import type { LessonBlock, LessonChart } from '../shared/courses'

type Step = { line: number; id: string; stage: string; parent: string; body: string[] }
export type Section = 'initial' | 'all' | { id: string; stage: string; entry?: boolean }

// Partition before resolving any chart, image or attachment. The author pass
// consumes the entire document; normal requests can see just one section.
export function lessonSteps(source: string, selection: Section) {
  const steps: Step[] = [], initial: string[] = [], full: string[] = []
  const owners = new Map<number, Step>()
  const chartsByStage = new Map<string, LessonChart>()
  const breaks = new Set<number>()
  const numbers: number[] = []
  let lineNo = 0
  let step: Step | undefined, fenced = false
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    lineNo++
    if (!fenced && /^<!--\s*\/?(?:exercise|reveal)\b/.test(line.trim()) && line.trim() !== '<!-- /reveal -->') {
      const match = line.trim().match(/^<!-- reveal ([a-z0-9_-]+) ([a-z0-9_-]+) ([a-z0-9_-]+) -->$/)
      if (!match || step) throw Error('第 ' + lineNo + ' 行 · 揭晓区域格式错误或存在嵌套')
      const [, id, parent, stage] = match
      for (const name of [id, stage, ...(parent === '-' ? [] : [parent])]) {
        if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)$/.test(name)) {
          throw Error('第 ' + lineNo + ' 行 · 无效阶段或题号 ' + name)
        }
      }
      if (stage === 'reference' || stage === parent || steps.some(s => s.id === id && s.stage === stage)) throw Error('第 ' + lineNo + ' 行 · ' + id + '/' + stage + ' 揭晓阶段重复或无效')
      if (selection === 'initial') breaks.add(initial.length)
      step = { line: lineNo, id, stage, parent, body: [] }
      steps.push(step)
      continue
    }
    if (!fenced && line.trim() === '<!-- /reveal -->') {
      if (!step) throw Error('第 ' + lineNo + ' 行 · 揭晓区域缺少起点')
      step = undefined
      continue
    }
    if (/^```[\w-]*\s*$/.test(line)) fenced = !fenced
    if (step && !fenced && /^\[[^\]]+\]\(/.test(line)) {
      throw Error('第 ' + lineNo + ' 行 · ' + step.id + '/' + step.stage + ' 源码和跳转链接应放在揭晓区域外')
    }
    if (step) owners.set(full.length, step)
    numbers.push(lineNo)
    full.push(line)
    ;(step?.body ?? initial).push(line)
  }
  if (step) throw Error('第 ' + step.line + ' 行 · ' + step.id + '/' + step.stage + ' 揭晓区域未结束')
  for (const [i, s] of steps.entries()) {
    if (steps.slice(i).some(t => t.id === s.id && t.stage === s.parent)) throw Error('第 ' + s.line + ' 行 · ' + s.id + '/' + s.stage + ' 揭晓父阶段必须在前')
  }
  if (steps.length && initial.some(line => /^(?:```hivelogic-(?:reveal|answer)|!\[)/.test(line))) {
    throw Error('分步章节的后续图、答案和参考图片必须放在揭晓区域内')
  }
  const selected = typeof selection === 'object' ? steps.find(s => s.id === selection.id && s.stage === selection.stage) : undefined
  if (typeof selection === 'object' && selection.entry && selected?.parent !== '-') throw Error('未声明独立练习')
  const stages = new Set<string>()
  if (selected && selected.parent !== '-') stages.add(`${selected.id}/${selected.parent}`)
  return {
    lines: selection === 'all' ? full : selected?.body ?? initial,
    stages,
    breaks,
    location(index: number) {
      const owner = owners.get(index)
      return '第 ' + (numbers[index] ?? index + 1) + ' 行' + (owner ? ' · ' + owner.id + '/' + owner.stage : '')
    },
    validateChart(index: number, chart: LessonChart, reveal: boolean) {
      if (chart.compareOnly) {
        const owner = owners.get(index)
        const parent = owner && chartsByStage.get(owner.id + '/' + owner.parent)
        if (!parent || !reveal) throw Error('compareOnly 必须是已声明父题的后续图')
        checkPrefix(parent, chart)
        return
      }
      if (!steps.length) {
        if (chart.exercise?.parent) throw Error('exercise.parent 后续图缺少揭晓区域')
        return
      }
      const owner = owners.get(index), ex = chart.exercise
      if (!owner && ex && steps.some(s => s.id === ex.id && s.stage === ex.stage)) {
        throw Error('题图 stage 与揭晓阶段重名')
      }
      if (owner && owner.parent !== '-' && !reveal) throw Error('父题的后续图须用 hivelogic-reveal')
      if (owner && (!ex || owner.id !== ex.id || owner.stage !== ex.stage || owner.parent !== (ex.parent ?? '-'))) {
        throw Error('练习图与揭晓区域不匹配')
      }
      if (!ex) return
      if (ex.parent) {
        const parent = chartsByStage.get(ex.id + '/' + ex.parent)
        if (!parent || !owner) throw Error('后续图缺少揭晓区域或父题')
        checkPrefix(parent, chart)
      }
      chartsByStage.set(ex.id + '/' + ex.stage, chart)
    },
    finish(blocks: LessonBlock[]) {
      const charts = blocks.flatMap(b => b.kind === 'chart' && b.chart.exercise ? [b.chart.exercise] : [])
      if (selected && charts.some(e => e.id !== selected.id || e.stage !== selected.stage || (e.parent ?? '-') !== selected.parent)) {
        throw Error('练习图与揭晓区域不匹配')
      }
      for (const ex of charts) {
        const next = steps.filter(s => s.id === ex.id && s.parent === ex.stage).map(s => s.stage)
        if (next.length) ex.next = next
      }
      for (const s of steps) {
        if (selection === 'all' && (!s.body.join('').trim() || (s.parent === '-' && !chartsByStage.has(s.id + '/' + s.stage)))) throw Error('第 ' + s.line + ' 行 · ' + s.id + '/' + s.stage + ' 揭晓内容为空或缺少独立题图')
        if (selection === 'all' && s.parent !== '-' && !stages.has(`${s.id}/${s.parent}`)) throw Error('第 ' + s.line + ' 行 · ' + s.id + '/' + s.stage + ' 揭晓区域缺少父题 ' + s.parent)
        if (selection !== 'all' && !selected && s.parent === '-') blocks.push({ kind: 'entry', exercise: s.id, stage: s.stage })
      }
    }
  }
}

export function checkPrefix(parent: LessonChart, child: LessonChart) {
  const a = parent.history, b = child.history
  const invalidLink = !child.compareOnly &&
    (child.exercise?.id !== parent.exercise?.id || child.exercise?.parent !== parent.exercise?.stage)
  const sameSample = child.compareOnly && child.markers?.length && child.bars.length === parent.bars.length
  if (invalidLink ||
    parent.timeframe !== child.timeframe || a?.provider !== b?.provider || a?.symbol !== b?.symbol || a?.market !== b?.market ||
    (!sameSample && child.bars.length <= parent.bars.length) || parent.bars.some((bar, i) => JSON.stringify(bar) !== JSON.stringify(child.bars[i]))) {
    throw Error('后续行情与父题前缀不一致，无法继承标注')
  }
}

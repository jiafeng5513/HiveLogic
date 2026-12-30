import type { LessonBlock } from '../../../shared/courses'

// Keep the current question and its explanation above the next reveal button.
export function stageBlocks(blocks: LessonBlock[]) {
  const groups: { block: LessonBlock; after: LessonBlock[] }[] = []
  for (const block of blocks) {
    const last = groups[groups.length - 1]
    if (last?.block.kind === 'chart' && last.block.chart.exercise?.next &&
        ['markdown', 'answer', 'image'].includes(block.kind)) last.after.push(block)
    else groups.push({ block, after: [] })
  }
  return groups
}

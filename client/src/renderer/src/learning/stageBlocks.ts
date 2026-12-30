import type { LessonBlock } from '../../../shared/courses'

// Keep the current question and its explanation above the next reveal button.
export function stageBlocks(blocks: LessonBlock[]) {
  const groups: { block: LessonBlock; after: LessonBlock[] }[] = []
  for (const block of blocks) {
    const last = groups[groups.length - 1]
    if (last?.block.kind === 'chart' && last.block.chart.exercise?.next &&
        !(block.kind === 'markdown' && block.separate) &&
        (['markdown', 'answer', 'image'].includes(block.kind) ||
          (block.kind === 'chart' && block.chart.exercise?.reference && !block.chart.exercise.next))) last.after.push(block)
    else groups.push({ block, after: [] })
  }
  return groups
}

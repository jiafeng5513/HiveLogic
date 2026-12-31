import type { StudyReport } from '../../../shared/ipc'

// Evaluate the forward window before filtering and pagination. Never borrow live bars.
export function comparisonsFor(rows: StudyReport['decisionIndex'], interval?: number) {
  if (!rows.length) return
  const byTime = new Map<number, { label: string; close: number; later?: number }>()
  for (const [i, { time, close }] of rows.entries()) {
    if (close === undefined) return
    const continuous = !interval || rows.slice(i+1, i+6).every((bar, j) => bar.time === time + (j+1)*interval)
    const later = continuous ? rows[i + 5]?.close : undefined
    const label = later === undefined ? '后续不足' : later > close ? '上涨' : later < close ? '下跌' : '持平'
    byTime.set(time, { label, close, later })
  }
  return byTime
}

export function matchDecisions(rows: StudyReport['decisionIndex'], tests: string[],
  comparisons: ReturnType<typeof comparisonsFor>, label?: string) {
  const matches: number[] = []
  rows.forEach(({ states, time }, i) => {
    if (label && comparisons?.get(time)?.label !== label) return
    if (tests.every((test, column) => !test || states[column] === test)) matches.push(i)
  })
  return matches
}

import { computed, shallowReactive, shallowRef } from 'vue'
import type { Problem } from '../../../shared/language'

export const byFile = shallowReactive(new Map<string, Problem[]>())
export const selectedProblem = shallowRef<Problem>()
export const problems = computed(() => [...byFile.keys()].sort().flatMap(path => byFile.get(path)!))
export const counts = computed(() => {
  const result = [0, 0, 0, 0, 0]
  for (const p of problems.value) result[p.severity]++
  return result
})
export const severityLabels = ['', '错误', '警告', '信息', '提示']
export function nextProblem(reverse: boolean) {
  const list = problems.value
  const index = list.findIndex(p => p === selectedProblem.value)
  if (index < 0) return list[reverse ? list.length - 1 : 0]
  return list[(index + (reverse ? -1 : 1) + list.length) % list.length]
}

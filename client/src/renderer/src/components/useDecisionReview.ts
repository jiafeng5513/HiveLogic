import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import type { Chart, CrosshairMovePayload } from '@tradecanvas/chart'
import { STUDY_PAGE_SIZE as size, type StudyDecision, type StudyPage, type StudyReport } from '@shared/ipc'
import { chartBar } from '../application/chart'
import { normalizeBarTime } from '../python/seriesCache'

export function useDecisionReview(
  report: Ref<StudyReport | undefined>, enabled: Ref<boolean>, pageIndex: Ref<number>,
  page: Ref<StudyPage | undefined>
) {
  const chart = shallowRef<Chart>()
  const table = ref<HTMLTableElement>()
  const filters = ref<string[]>([])
  const selected = ref<number>()
  const locked = ref(false)
  const excluded = ref(false)
  const outcomeFilter = ref('')
  // Compare the unfiltered replay, never the next five matches or the live chart.
  const comparisons = computed(() => {
    const rows = report.value?.decisionIndex
    if (!rows?.length) return
    const byTime = new Map<number, { label: string; close: number; later?: number }>()
    for (const [i, { time, close }] of rows.entries()) {
      // Older SDKs omit closes. Never infer missing values from the live chart.
      if (close === undefined) return
      const later = rows[i + 5]?.close
      const label = later === undefined ? '后续不足' : later > close ? '上涨' : later < close ? '下跌' : '持平'
      byTime.set(time, { label, close, later })
    }
    return byTime
  })
  const matches = computed(() => {
    const rows: number[] = []
    report.value?.decisionIndex.forEach(({ states, time }, i) => {
      if (outcomeFilter.value && comparisons.value?.get(time)?.label !== outcomeFilter.value) return
      if (filters.value.every((test, column) => !test || states[column] === test)) rows.push(i)
    })
    return rows
  })
  const positions = computed(() => {
    const index = new Map<number, number>()
    const data = report.value
    if (data) matches.value.forEach((row, i) => index.set(data.decisionIndex[row].time, i))
    return index
  })
  const cache = new Map<number, Promise<StudyDecision[]>>()
  function load(id: string, index: number) {
    const existing = cache.get(index)
    if (existing) return existing
    const task = window.api.studyPage(id, 'decisions', index).then(p => p.decisions)
    cache.set(index, task)
    task.catch(() => { if (cache.get(index) === task) cache.delete(index) })
    if (cache.size > 4) cache.delete(cache.keys().next().value!)
    return task
  }
  async function readPage(id: string, index: number): Promise<StudyPage> {
    const ids = matches.value.slice(index * size, (index + 1) * size)
    const decisions = await Promise.all(ids.map(async i => {
      const rows = await load(id, Math.floor(i / size))
      return rows[i % size]
    }))
    return { decisions, fills: [], trades: [] }
  }

  let mirrored: Chart | undefined
  function clearLine() {
    if (!mirrored) return
    try { mirrored.setCrosshairTime(null) } catch { /* chart already closed */ }
    mirrored = undefined
  }
  function follow() {
    clearLine()
    locked.value = false
    selected.value = undefined
    excluded.value = false
  }
  function select(time: number, fixed: boolean) {
    const i = positions.value.get(time)
    excluded.value = i === undefined
    selected.value = i === undefined ? undefined : time
    if (i === undefined) return
    pageIndex.value = Math.floor(i / size)
    locked.value = fixed
  }
  function onMove({ payload }: { payload: CrosshairMovePayload }) {
    if (locked.value) return
    const time = payload.time ?? payload.bar?.time
    if (time !== undefined) select(normalizeBarTime(time), false)
  }
  watch([chart, enabled], ([host, active], _, cleanup) => {
    if (!active || !host) return
    host.on('crosshairMove', onMove)
    cleanup(() => {
      try { host.off('crosshairMove', onMove) } catch { /* chart already closed */ }
      clearLine()
    })
  })
  watch([chart, enabled, selected, locked], ([host, active, time, fixed]) => {
    clearLine()
    if (!active || !host || !fixed || time === undefined) return
    const bar = chartBar(host, time)
    if (bar) {
      host.setCrosshairTime(bar.time)
      mirrored = host
    }
  }, { flush: 'post' })
  watch([selected, page, enabled], () => {
    if (!enabled.value || selected.value === undefined) return
    const row = table.value?.querySelector<HTMLElement>('tr.focused')
    const scroller = table.value?.parentElement
    if (!row || !scroller) return
    // Scroll only the ledger, keeping the chart and report header in place.
    const bounds = scroller.getBoundingClientRect()
    const top = bounds.top + (table.value?.tHead?.offsetHeight ?? 0)
    const rect = row.getBoundingClientRect()
    if (rect.top < top || rect.bottom > bounds.bottom)
      scroller.scrollTop += rect.top - top - Math.max(0, (bounds.bottom - top - rect.height) / 2)
  }, { flush: 'post' })
  function reset() {
    follow()
    outcomeFilter.value = ''
    filters.value = report.value?.checkNames.map(() => '') ?? []
    pageIndex.value = 0
  }
  watch(report, () => { cache.clear(); reset() }, { flush: 'sync' })
  watch([filters, outcomeFilter], () => { follow(); pageIndex.value = 0 }, { deep: true, flush: 'sync' })
  return { chart, table, filters, comparisons, outcomeFilter, selected, locked, excluded, matches, follow, select, reset, readPage }
}

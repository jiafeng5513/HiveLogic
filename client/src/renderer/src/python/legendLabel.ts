import type { Chart } from '@tradecanvas/chart'
import type { PythonBridgeIndicator } from './bridgeIndicator'

/**
 * TradeCanvas chip labels hard-cap at 3 numeric params (`LABEL_NUMBERS`).
 * Rebuild the legend name with every declared input so Vegas etc. show in full.
 */
export function formatFullChipLabel(
  shortName: string,
  inputKeys: string[],
  params: Record<string, unknown>,
  historyShortfall?: { needed: number; have: number } | null
): string {
  const nums = inputKeys
    .filter((k) => k !== '_rev')
    .map((k) => params[k])
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    .map((v) => String(Number(v.toFixed(4))))
  // Drop any trailing numbers / shortfall suffix already baked into shortName.
  const base =
    shortName
      .replace(/\s*·\s*历史不足.*$/u, '')
      .replace(/(?:\s+\d+(?:\.\d+)?)+\s*$/u, '')
      .trim() || shortName
  const core = nums.length ? `${base} ${nums.join(' ')}` : base
  if (historyShortfall && historyShortfall.have < historyShortfall.needed) {
    return `${core} · 历史不足 ${historyShortfall.have}/${historyShortfall.needed}`
  }
  return core
}

function sanitizeParams(params: Record<string, unknown> | undefined | null): Record<string, unknown> {
  if (!params) return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(params)) {
    if (key === '_rev') continue
    if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
      out[key] = value
    }
  }
  return out
}

export function patchPythonLegendLabels(
  root: ParentNode,
  chart: Chart,
  livePlugins: Map<string, PythonBridgeIndicator> | undefined
): void {
  if (!livePlugins || livePlugins.size === 0) return

  for (const row of root.querySelectorAll<HTMLElement>('.tcw-ind-legend-row')) {
    const instanceId = row.dataset.instance
    if (!instanceId) continue
    let cfg: { id: string; params: Record<string, unknown> } | null = null
    try {
      cfg = chart.getIndicatorConfig(instanceId) as {
        id: string
        params: Record<string, unknown>
      } | null
    } catch {
      continue
    }
    if (!cfg?.id) continue
    const plugin = livePlugins.get(cfg.id)
    if (!plugin) continue

    const nameEl = row.querySelector('.tcw-ind-legend-name')
    if (!nameEl) continue

    const inputKeys = Object.keys(plugin.descriptor.inputs ?? {})
    if (!inputKeys.length) continue

    const label = formatFullChipLabel(
      plugin.descriptor.shortName || plugin.descriptor.name,
      inputKeys,
      sanitizeParams(cfg.params),
      plugin.historyShortfall
    )
    if (nameEl.textContent !== label) {
      nameEl.textContent = label
    }
  }
}

/** Keep patching as TC rewrites legend rows (crosshair / style / params). */
export function watchPythonLegendLabels(
  root: HTMLElement,
  getChart: () => Chart | null,
  getLivePlugins: () => Map<string, PythonBridgeIndicator> | undefined
): () => void {
  let raf = 0
  const run = (): void => {
    raf = 0
    const chart = getChart()
    if (!chart) return
    patchPythonLegendLabels(root, chart, getLivePlugins())
  }
  const schedule = (): void => {
    if (raf) return
    raf = window.requestAnimationFrame(run)
  }
  const obs = new MutationObserver(schedule)
  obs.observe(root, { subtree: true, childList: true, characterData: true })
  schedule()
  return () => {
    obs.disconnect()
    if (raf) window.cancelAnimationFrame(raf)
  }
}

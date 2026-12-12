/** Align TradeCanvas chart + widget chrome with HiveLogic `styles/app.css`. */

import { GRAPHITE_DARK_THEME, type Theme } from '@tradecanvas/chart'

/** App shell tokens (keep in sync with `:root` in `styles/app.css`). */
export const APP_BG = {
  app: '#1e1e1e',
  panel: '#252526',
  elevated: '#2d2d2d',
  hover: '#2a2d2e',
  active: '#37373d',
  border: '#3c3c3c',
  borderSoft: '#333333',
  text: '#cccccc',
  textMuted: '#8b8b8b',
  textStrong: '#f3f3f3',
  accent: '#3794ff',
  accentSoft: 'rgba(55, 148, 255, 0.16)'
} as const

/** Chart canvas theme: Graphite candles on HiveLogic ground. */
export const HIVELOGIC_DARK_THEME: Theme = {
  ...GRAPHITE_DARK_THEME,
  name: 'dark',
  background: APP_BG.app,
  text: APP_BG.textStrong,
  textSecondary: APP_BG.textMuted,
  grid: '#2a2a2a',
  crosshair: '#6e6e6e',
  lineColor: APP_BG.textStrong,
  areaTopColor: 'rgba(243, 243, 243, 0.14)',
  areaBottomColor: 'rgba(243, 243, 243, 0)',
  volumeUp: 'rgba(243, 243, 243, 0.14)',
  volumeDown: 'rgba(243, 243, 243, 0.08)',
  axisLine: APP_BG.borderSoft,
  axisLabel: APP_BG.textMuted,
  axisLabelBackground: APP_BG.elevated
}

/** Widget chrome CSS vars — override Graphite ink (#131416) after TC applies its preset. */
export const HIVELOGIC_TCW_CHROME: Record<string, string> = {
  '--tcw-bg': APP_BG.app,
  '--tcw-bg-surface': APP_BG.panel,
  '--tcw-bg-elevated': APP_BG.elevated,
  '--tcw-border': APP_BG.borderSoft,
  '--tcw-text': APP_BG.text,
  '--tcw-text-muted': APP_BG.textMuted,
  '--tcw-text-dim': APP_BG.textMuted,
  '--tcw-accent': APP_BG.accent,
  '--tcw-accent-soft': APP_BG.accentSoft,
  '--tcw-accent-fill': APP_BG.accent,
  '--tcw-accent-ink': '#ffffff',
  '--tcw-active-bg': 'rgba(55, 148, 255, 0.18)',
  '--tcw-hover-bg': APP_BG.hover,
  '--tcw-on-bg': 'rgba(55, 148, 255, 0.18)',
  '--tcw-on-fg': APP_BG.textStrong,
  '--tcw-on-icon-bg': 'rgba(55, 148, 255, 0.22)',
  '--tcw-on-icon-fg': APP_BG.textStrong
}

export function applyHivelogicTcwChrome(el: HTMLElement): void {
  for (const [name, value] of Object.entries(HIVELOGIC_TCW_CHROME)) {
    el.style.setProperty(name, value)
  }
}

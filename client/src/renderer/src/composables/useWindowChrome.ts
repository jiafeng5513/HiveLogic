import { onMounted, reactive, readonly } from 'vue'
import type { WindowChrome } from '../../../shared/ipc'

const chrome = reactive<WindowChrome>({
  platform: 'win32',
  usesNativeControls: false,
  leftInset: 0,
  rightInset: 0,
  titleBarHeight: 44
})

const MIN_TOPBAR_H = 44

let loading: Promise<void> | null = null

function applyChrome(info: WindowChrome): void {
  Object.assign(chrome, info)
  const topbarH = Math.max(MIN_TOPBAR_H, info.titleBarHeight || MIN_TOPBAR_H)
  document.documentElement.style.setProperty('--titlebar-left-inset', `${info.leftInset}px`)
  document.documentElement.style.setProperty('--titlebar-right-inset', `${info.rightInset}px`)
  document.documentElement.style.setProperty('--topbar-h', `${topbarH}px`)
  document.documentElement.dataset.platform = info.platform
}

export async function loadWindowChrome(): Promise<WindowChrome> {
  if (!loading) {
    loading = window.api.getChrome().then(applyChrome)
  }
  await loading
  return chrome
}

export function useWindowChrome() {
  onMounted(() => {
    void loadWindowChrome()
  })

  return { chrome: readonly(chrome) }
}

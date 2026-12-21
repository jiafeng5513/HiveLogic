import { reactive, shallowRef } from 'vue'
import { requestWorkspaceUiPersist } from '../utils/workspaceUiPersist'
import { toWorkspaceRelative } from '../utils/workspacePaths'
import { activeDocument, bottomLogs, documents, type Zone } from '../components/dock/placement'

export const locations = {
  study: ['bottom', 'main'],
  editor: ['right', 'main'],
  logs: ['right', 'bottom']
} as const
export type ViewKind = keyof typeof locations
type Preference = Zone | 'last'
export type DockLayout = {
  preferences: Record<ViewKind, Preference>
  last: Partial<Record<ViewKind, Zone>>
  height?: number
  collapsed: boolean
  mainFiles: string[]
  activeFile?: string
  logs: 'right' | 'bottom'
}
const defaults = (): DockLayout => ({
  preferences: { study: 'bottom', editor: 'right', logs: 'right' },
  last: {}, height: undefined, collapsed: false, mainFiles: [], logs: 'right'
})
export const dockLayout = reactive(defaults())
export const restoredLayout = shallowRef<DockLayout>()
function allowed(kind: ViewKind, zone: unknown): zone is Zone {
  return locations[kind].some(value => value === zone)
}
export function initialZone(kind: ViewKind): Zone {
  const choice = dockLayout.preferences[kind]
  return choice === 'last' ? dockLayout.last[kind] ?? locations[kind][0] : choice
}
export function setPreference(kind: ViewKind, choice: string) {
  if (choice !== 'last' && !allowed(kind, choice)) return
  dockLayout.preferences[kind] = choice
  requestWorkspaceUiPersist()
}
export function recordMove(kind: ViewKind, zone: Zone) {
  if (!allowed(kind, zone)) return
  dockLayout.last[kind] = zone
  requestWorkspaceUiPersist()
}
export function hydrateDockLayout(raw?: Partial<DockLayout>) {
  const next = defaults()
  for (const kind of Object.keys(locations) as ViewKind[]) {
    const pref = raw?.preferences?.[kind]
    const last = raw?.last?.[kind]
    if (pref === 'last' || allowed(kind, pref)) next.preferences[kind] = pref
    if (allowed(kind, last)) next.last[kind] = last
  }
  if (typeof raw?.height === 'number' && Number.isFinite(raw.height) && raw.height > 0)
    next.height = Math.round(raw.height)
  next.collapsed = raw?.collapsed === true
  if (raw?.logs === 'bottom') next.logs = 'bottom'
  if (Array.isArray(raw?.mainFiles)) {
    next.mainFiles = [...new Set(raw.mainFiles.filter(p => typeof p === 'string' && !!p))]
    if (raw.activeFile && next.mainFiles.includes(raw.activeFile)) next.activeFile = raw.activeFile
  }
  Object.assign(dockLayout, next, { activeFile: next.activeFile })
  restoredLayout.value = next
}
export function exportDockLayout(root: string): DockLayout {
  const saved: DockLayout = {
    preferences: { ...dockLayout.preferences }, last: { ...dockLayout.last },
    height: dockLayout.height, collapsed: dockLayout.collapsed,
    mainFiles: [], logs: bottomLogs.value ? 'bottom' : 'right'
  }
  for (const id of documents.keys()) {
    if (!id.startsWith('file:')) continue
    const relative = toWorkspaceRelative(root, id.slice(5))
    if (!relative) continue
    saved.mainFiles.push(relative)
    if (id === activeDocument.value) saved.activeFile = relative
  }
  return saved
}

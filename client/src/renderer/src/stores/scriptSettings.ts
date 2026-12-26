import { requestWorkspaceUiPersist } from '../utils/workspaceUiPersist'
import type { StudyInputs } from './study'

type Inputs = Record<string, unknown>
export type ScriptSettings = Record<string, Record<string, Inputs | StudyInputs>>
let settings = new Map<string, ScriptSettings[string]>()

export function hydrateScripts(data?: ScriptSettings) {
  settings = new Map(Object.entries(data ?? {}))
}
export function exportScripts() {
  return Object.fromEntries(settings)
}
export function readScript<T extends Inputs>(path: string, scope: string): T | undefined {
  return settings.get(path)?.[scope] as T | undefined
}
export function rememberScript(path: string, scope: string, inputs: Inputs) {
  const groups = settings.get(path) ?? {}
  if (JSON.stringify(groups[scope]) === JSON.stringify(inputs)) return
  settings.set(path, { ...groups, [scope]: inputs })
  requestWorkspaceUiPersist()
}
export function relocateScripts(path: string, target?: string) {
  for (const [key, value] of [...settings]) {
    if (key !== path && !key.startsWith(path + '/')) continue
    settings.delete(key)
    if (target) settings.set(target + key.slice(path.length), value)
  }
  requestWorkspaceUiPersist()
}

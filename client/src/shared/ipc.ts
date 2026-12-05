export const IPC = {
  openWorkspace: 'workspace:open',
  createWorkspace: 'workspace:create',
  workspaceExists: 'workspace:exists',
  readTextFile: 'fs:readText',
  writeTextFile: 'fs:writeText',
  listIndicators: 'workspace:listIndicators',
  ensureDemoIndicator: 'workspace:ensureDemo'
} as const

export type WorkspaceResult = {
  path: string
  name: string
}

export type IndicatorFile = {
  name: string
  path: string
}

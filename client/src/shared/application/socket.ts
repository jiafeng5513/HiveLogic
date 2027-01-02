import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { lstatSync, readFileSync } from 'node:fs'
import type { Socket } from 'node:net'
import { z } from 'zod'

export const limit = 256 * 1024
export function directory(profile: string) {
  if (!z.uuid().safeParse(profile).success) throw Error('Invalid profile')
  // Electron and the stdio host can have different TEMP variables.
  return process.platform === 'win32'
    ? join(homedir(), 'AppData', 'Local', 'hl-' + profile)
    : '/tmp/hl-' + profile
}

// Independent of both the public pairing alias and the single-use token.
export function endpoint(profile: string, pipe?: string) {
  if (process.platform !== 'win32') return directory(profile) + '/bridge'
  return '\\\\.\\pipe\\hivelogic-' + z.uuid().parse(pipe)
}

// Windows ignores POSIX modes. Restrict the empty directory before publishing
// the ticket. The stdio process independently checks both objects.
export async function windowsAcl(dir: string, initialize: boolean, pipe?: string) {
  const script = `
$ErrorActionPreference = 'Stop'
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$root = $env:HL_PAIR_DIR
$paths = @($root)
if ($env:HL_PAIR_INIT -eq '1') {
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetOwner($sid)
  $acl.SetAccessRuleProtection($true, $false)
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
    $sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
  [IO.Directory]::SetAccessControl($root, $acl)
} else {
  $paths += [IO.Path]::Combine($root, 'ticket')
}
function Assert-Private($acl) {
  $rules = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
  if (!$rules.Count) { exit 1 }
  foreach ($rule in $rules) {
    if ($rule.IdentityReference -ne $sid -or $rule.AccessControlType -ne 'Allow') { exit 1 }
  }
}
if ($env:HL_PIPE_ID) {
  $client = [IO.Pipes.NamedPipeClientStream]::new('.', ('hivelogic-' + $env:HL_PIPE_ID),
    [IO.Pipes.PipeAccessRights]'ReadWrite,ChangePermissions', 'None', 'Anonymous', 'None')
  try {
    $client.Connect(1500)
    $security = [IO.Pipes.PipeSecurity]::new()
    $security.SetAccessRuleProtection($true, $false)
    $security.AddAccessRule([IO.Pipes.PipeAccessRule]::new($sid, 'FullControl', 'Allow'))
    $client.SetAccessControl($security)
    Assert-Private ($client.GetAccessControl())
  } finally { $client.Dispose() }
}
foreach ($path in $paths) {
  $item = Get-Item -LiteralPath $path -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
  $acl = $item.GetAccessControl()
  if ($acl.GetOwner([Security.Principal.SecurityIdentifier]) -ne $sid) { exit 1 }
  if ($path -eq $root -and !$acl.AreAccessRulesProtected) { exit 1 }
  Assert-Private $acl
}
`
  const root = process.env.SystemRoot
  if (!root) throw Error('Missing Windows system directory')
  await promisify(execFile)(join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 5000, env: { ...process.env, HL_PAIR_DIR: dir, HL_PIPE_ID: pipe ?? '', HL_PAIR_INIT: initialize ? '1' : '0' } })
}

export async function readTicket(profile: string) {
  const dir = directory(profile)
  const file = join(dir, 'ticket')
  if (process.platform === 'win32') await windowsAcl(dir, false)
  for (const path of [dir, file]) {
    const stat = lstatSync(path)
    if (process.platform !== 'win32' && (stat.uid !== process.getuid?.() || (stat.mode & 0o077)))
      throw Error('Unsafe profile')
    if (path === dir ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1 || stat.size > 1024)
      throw Error('Unsafe profile')
  }
  const ticket = z.strictObject({ token: z.uuid(), expires: z.int(), pipe: z.uuid().optional() })
    .parse(JSON.parse(readFileSync(file, 'utf8')))
  if (ticket.expires <= Date.now()) throw Error('Expired profile')
  return { token: ticket.token, path: endpoint(profile, ticket.pipe) }
}

// Bound incomplete frames as well as complete messages.
export function receive(socket: Socket, max: number, handle: (frame: unknown) => void) {
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', chunk => {
    buffer += chunk
    try {
      let end
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end)
        if (Buffer.byteLength(line) > max) throw Error()
        buffer = buffer.slice(end + 1)
        handle(JSON.parse(line))
      }
      if (Buffer.byteLength(buffer) > max) socket.destroy()
    } catch { socket.destroy() }
  })
}

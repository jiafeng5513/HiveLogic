import { spawn } from 'child_process'
import type { StudyReport, StudyRequest } from '../shared/ipc'
import { getStatus } from './pythonRuntime'

export function runStudy(request: StudyRequest, snapshot?: { id: string; path: string }): Promise<StudyReport> {
  const env = getStatus().env
  if (!env.gateOpen || !env.selectedPython) throw new Error('请先配置 Python SDK')
  if (!Array.isArray(request.bars) || request.bars.length > 300) throw new Error('最多 300 根')
  const proc = spawn(env.selectedPython, ['-I', '-B', '-m', 'hivelogic.study', request.workspace], {
    cwd: env.packageRoot ?? undefined, stdio: 'pipe', timeout: 30000
  })
  return new Promise((resolve, reject) => {
    let output = ''
    let error = ''
    proc.on('error', reject)
    proc.stdin.on('error', (e) => { if (!error) error = e.message })
    proc.stdout.setEncoding('utf8').on('data', (chunk) => {
      output += chunk
      if (output.length > 2_000_000) proc.kill()
    })
    proc.stderr.setEncoding('utf8').on('data', (chunk) => { error = (error + chunk).slice(-1800) })
    proc.on('close', (code) => {
      if (code !== 0) return reject(new Error(error || '研究进程超时或中断'))
      try { resolve(JSON.parse(output)) } catch { reject(new Error('研究报告格式错误')) }
    })
    proc.stdin.end(JSON.stringify({ ...request, snapshot }))
  })
}

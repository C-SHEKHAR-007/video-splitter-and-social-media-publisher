import { spawn } from 'node:child_process'
import type { EngineStatus, ToolStatus } from '@shared/engine'
import { binaryPath } from './binaries'

/** Runs `<bin> -version` and returns its first line, or null if it can't run. */
export function toolVersion(bin: string): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn(bin, ['-version'], { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000)
    child.stdout.on('data', (d: Buffer) => (out += d.toString()))
    child.on('error', () => {
      clearTimeout(timer)
      resolve(null)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const first = out.split('\n')[0]?.trim() ?? ''
      resolve(code === 0 && /version/i.test(first) ? first : null)
    })
  })
}

async function tool(name: 'ffmpeg' | 'ffprobe'): Promise<ToolStatus> {
  const path = binaryPath(name)
  const version = await toolVersion(path)
  return { path, ok: version !== null, version }
}

export async function checkEngine(): Promise<EngineStatus> {
  const [ffmpeg, ffprobe] = await Promise.all([tool('ffmpeg'), tool('ffprobe')])
  return { ffmpeg, ffprobe }
}

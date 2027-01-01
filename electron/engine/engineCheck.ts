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

/** Pure: "ffmpeg version 4.4.2-0ubuntu0.22.04.1 …" → [4, 4]. Null for builds without a number (git). */
export function parseVersion(line: string | null): [number, number] | null {
  const m = /version n?(\d+)\.(\d+)/.exec(line ?? '')
  return m ? [Number(m[1]), Number(m[2])] : null
}

const versions = new Map<string, Promise<string | null>>()

/** Is the ffmpeg in use this version or newer? Asked once per binary; unnumbered builds count as new. */
export async function ffmpegAtLeast(major: number, minor: number): Promise<boolean> {
  const path = binaryPath('ffmpeg')
  const line = versions.get(path) ?? toolVersion(path)
  versions.set(path, line)
  const version = parseVersion(await line)
  return !version || version[0] > major || (version[0] === major && version[1] >= minor)
}

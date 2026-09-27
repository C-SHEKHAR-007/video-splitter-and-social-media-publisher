import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, stat, statfs } from 'node:fs/promises'
import type { Encoder } from '@shared/export'
import { binaryPath } from './binaries'

/** ffmpeg exits 0 for a real 1-second encode on this encoder (PLAN §7.2: show only if a test encode succeeds). */
function testEncode(encoder: Encoder): Promise<boolean> {
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=1080x1920:r=30:d=1',
    '-c:v',
    encoder,
    '-pix_fmt',
    'yuv420p',
    '-f',
    'null',
    '-',
  ]
  return new Promise((resolve) => {
    const child = spawn(binaryPath('ffmpeg'), args, { stdio: 'ignore' })
    const timer = setTimeout(() => child.kill('SIGKILL'), 15_000)
    child.on('error', () => resolve(false))
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve(code === 0)
    })
  })
}

let cached: Promise<Encoder[]> | null = null

/** libx264 first, then any hardware encoders that actually work here. VAAPI is not offered (unverified). */
export function availableEncoders(): Promise<Encoder[]> {
  cached ??= (async () => {
    const found: Encoder[] = []
    if (await testEncode('libx264')) found.push('libx264')
    if (await testEncode('h264_nvenc')) found.push('h264_nvenc')
    return found
  })()
  return cached
}

const BENCH_ARGS: Record<Encoder, string[]> = {
  libx264: ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20'],
  h264_nvenc: ['-c:v', 'h264_nvenc', '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', '22', '-b:v', '0'],
  h264_vaapi: [],
}

let speeds: Promise<Partial<Record<Encoder, number>>> | null = null

/** Measured encode speed (× realtime) at 1080×1920, Balanced quality, for each working encoder. Once per session. */
export function encoderSpeeds(): Promise<Partial<Record<Encoder, number>>> {
  speeds ??= (async () => {
    const out: Partial<Record<Encoder, number>> = {}
    for (const encoder of await availableEncoders()) {
      const seconds = 3
      const started = performance.now()
      const ok = await new Promise<boolean>((resolve) => {
        const args = [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          `testsrc2=s=1080x1920:r=30:d=${seconds}`,
          ...BENCH_ARGS[encoder],
          '-pix_fmt',
          'yuv420p',
          '-f',
          'null',
          '-',
        ]
        const child = spawn(binaryPath('ffmpeg'), args, { stdio: 'ignore' })
        child.on('error', () => resolve(false))
        child.on('close', (code) => resolve(code === 0))
      })
      if (ok) out[encoder] = Math.round((seconds / ((performance.now() - started) / 1000)) * 10) / 10
    }
    return out
  })()
  return speeds
}

export interface OutputInfo {
  exists: boolean
  writable: boolean
  freeBytes: number | null
}

export async function outputInfo(dir: string): Promise<OutputInfo> {
  const s = await stat(dir).catch(() => null)
  if (!s?.isDirectory()) return { exists: false, writable: false, freeBytes: null }
  const writable = await access(dir, constants.W_OK).then(
    () => true,
    () => false,
  )
  const fs = await statfs(dir).catch(() => null)
  return { exists: true, writable, freeBytes: fs ? fs.bavail * fs.bsize : null }
}

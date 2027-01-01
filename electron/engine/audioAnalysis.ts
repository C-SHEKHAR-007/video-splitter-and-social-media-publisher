import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { LEVELS_PER_SECOND, type AudioLevels } from '@shared/audio'
import type { MediaInfo } from '@shared/media'
import { appDir } from './appDirs'
import { touch, writeAtomic } from './cacheFiles'
import { binaryPath } from './binaries'

const RATE = 4000 // Hz: keeps the speech band's energy, small enough to stream a 2-hour file quickly
const WINDOW = RATE / LEVELS_PER_SECOND // samples per bucket (20 ms)

/** Pure: RMS dB of each 20 ms window of mono s16 samples, mapped to 0..255 (−80..0 dBFS). */
export function levelsFromSamples(samples: Int16Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(samples.length / WINDOW))
  for (let b = 0; b < out.length; b++) {
    let sum = 0
    const end = Math.min(samples.length, (b + 1) * WINDOW)
    for (let i = b * WINDOW; i < end; i++) sum += samples[i]! * samples[i]!
    const rms = Math.sqrt(sum / Math.max(1, end - b * WINDOW)) / 32768
    const db = rms > 0 ? 20 * Math.log10(rms) : -80
    out[b] = Math.round(((Math.max(-80, Math.min(0, db)) + 80) / 80) * 255)
  }
  return out
}

/**
 * Loudness of the source audio from the video's first frame on (the timeline's zero), decoded once and cached (for the waveform and quiet-point cuts).
 */
export async function analyseAudio(
  path: string,
  info: MediaInfo,
  onProgress?: (fraction: number) => void,
): Promise<AudioLevels | null> {
  if (!info.hasAudio) return null
  const { mtimeMs, size } = await stat(path)
  const key = createHash('sha1').update(`${path}|${mtimeMs}|${size}|lv2`).digest('hex')
  const cache = join(await appDir('analysis'), `${key}.levels`)
  try {
    const levels = new Uint8Array(await readFile(cache))
    void touch(cache)
    return { levels, perSecond: LEVELS_PER_SECOND }
  } catch {
    /* not analysed yet */
  }

  const args = [
    '-v',
    'error',
    ...(info.videoStart ? ['-ss', String(info.videoStart)] : []),
    '-i',
    path,
    '-vn',
    '-map',
    '0:a:0',
    // Sound that starts later than the video is silence until then, not pulled forward.
    '-af',
    `aresample=${RATE}:async=1:first_pts=0`,
    '-ac',
    '1',
    '-ar',
    String(RATE),
    '-f',
    's16le',
    'pipe:1',
  ]
  const levels = await new Promise<Uint8Array>((resolve, reject) => {
    const child = spawn(binaryPath('ffmpeg'), args)
    const expectedBytes = info.duration * RATE * 2
    const chunks: Uint8Array[] = []
    let carry = Buffer.alloc(0)
    let bytes = 0
    let err = ''
    child.stdout.on('data', (d: Buffer) => {
      bytes += d.length
      // Process whole windows as they arrive; keep the remainder for the next chunk.
      const data = Buffer.concat([carry, d])
      const usable = data.length - (data.length % (WINDOW * 2))
      carry = data.subarray(usable)
      if (usable > 0) {
        const aligned = new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + usable))
        chunks.push(levelsFromSamples(aligned))
      }
      onProgress?.(Math.min(1, bytes / expectedBytes))
    })
    child.stderr.on('data', (d: Buffer) => (err += d.toString()))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(err.trim() || 'Audio analysis failed'))
      if (carry.length >= 2)
        chunks.push(
          levelsFromSamples(
            new Int16Array(
              carry.buffer.slice(carry.byteOffset, carry.byteOffset + carry.length - (carry.length % 2)),
            ),
          ),
        )
      const total = chunks.reduce((n, c) => n + c.length, 0)
      const out = new Uint8Array(total)
      let o = 0
      for (const c of chunks) {
        out.set(c, o)
        o += c.length
      }
      onProgress?.(1)
      resolve(out)
    })
  })
  await writeAtomic(cache, levels)
  return { levels, perSecond: LEVELS_PER_SECOND }
}

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { FpsFraction, MediaInfo } from '@shared/media'
import type { KeyframeInfo } from '@shared/export'
import { appDir } from './appDirs'
import { writeAtomic } from './cacheFiles'
import { binaryPath } from './binaries'
import { runFfmpeg } from './runner'

function run(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args)
    const out: Buffer[] = []
    let err = ''
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.on('data', (d: Buffer) => (err += d.toString()))
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0 ? resolve(Buffer.concat(out).toString()) : reject(new Error(err.trim() || `${bin} failed`)),
    )
  })
}

/** Pure: keyframe frame numbers from `ffprobe -show_entries packet=pts_time,flags -of csv=p=0` output. */
export function parseKeyframes(csv: string, fps: FpsFraction): number[] {
  const rows = csv
    .split('\n')
    .map((l) => l.trim().split(','))
    .filter((r) => r.length >= 2 && r[0] !== '' && r[0] !== 'N/A')
  if (!rows.length) return []
  const pts = rows.map((r) => Number(r[0]))
  const first = Math.min(...pts)
  const frames = rows
    .filter((r) => r[1]!.includes('K'))
    .map((r) => Math.round(((Number(r[0]) - first) * fps.num) / fps.den))
  return [...new Set(frames)].sort((a, b) => a - b)
}

/** Pure: ffmpeg args for a stream copy of [startFrame, endFrame), both on keyframes (PLAN rev. 4). */
export function buildCopyArgs(job: {
  sourcePath: string
  fps: FpsFraction
  startFrame: number
  endFrame: number
  includeAudio: boolean
  outputPath: string
}): string[] {
  const frames = job.endFrame - job.startFrame
  if (frames <= 0) throw new Error('A part must contain at least one frame')
  const sec = (f: number) => Number(((f * job.fps.den) / job.fps.num).toFixed(6))
  // Seeking half a frame past the keyframe makes the demuxer start exactly at that keyframe.
  const seek = Number((sec(job.startFrame) + (0.5 * job.fps.den) / job.fps.num).toFixed(6))
  return [
    '-hide_banner',
    '-loglevel',
    'warning',
    '-y',
    '-nostats',
    '-progress',
    'pipe:1',
    '-ss',
    String(seek),
    '-i',
    job.sourcePath,
    '-map',
    '0:v:0',
    ...(job.includeAudio ? ['-map', '0:a:0?'] : []),
    '-c',
    'copy',
    '-frames:v',
    String(frames),
    '-t',
    String(sec(frames)),
    '-avoid_negative_ts',
    'make_zero',
    ...(job.includeAudio ? [] : ['-an']),
    '-movflags',
    '+faststart',
    job.outputPath,
  ]
}

async function countFrames(path: string): Promise<number> {
  const out = await run(binaryPath('ffprobe'), [
    '-v',
    'error',
    '-count_frames',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=nb_read_frames',
    '-of',
    'csv=p=0',
    path,
  ])
  return Number(out.trim())
}

/**
 * Keyframes + whether stream copy is exact for this file. Checked empirically: one GOP is copied and its
 * decoded frames counted. Open-GOP HEVC (x265's default) loses frames at cuts, so it is refused.
 */
export async function analyseKeyframes(path: string, info: MediaInfo): Promise<KeyframeInfo> {
  const { mtimeMs, size } = await stat(path)
  const key = createHash('sha1').update(`${path}|${mtimeMs}|${size}|kf1`).digest('hex')
  const cache = join(await appDir('analysis'), `${key}.keyframes.json`)
  try {
    return JSON.parse(await readFile(cache, 'utf8')) as KeyframeInfo
  } catch {
    /* not analysed yet */
  }

  const csv = await run(binaryPath('ffprobe'), [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'packet=pts_time,flags',
    '-of',
    'csv=p=0',
    path,
  ])
  const keyframes = parseKeyframes(csv, info.fps).filter((f) => f < info.frameCount)
  let result: KeyframeInfo

  if (keyframes.length < 2) {
    result = {
      keyframes,
      copyable: false,
      reason: 'This video has only one keyframe, so it can only be cut by re-encoding.',
    }
  } else {
    // Copy a GOP that is followed by another keyframe and check no frame is lost.
    const i = keyframes.length > 2 ? 1 : 0
    const [start, end] = [keyframes[i]!, keyframes[i + 1]!]
    const dir = join(await appDir('tmp'), `copycheck-${key}`)
    await mkdir(dir, { recursive: true })
    const out = join(dir, 'gop.mp4')
    try {
      const r = await runFfmpeg(
        buildCopyArgs({
          sourcePath: path,
          fps: info.fps,
          startFrame: start,
          endFrame: end,
          includeAudio: false,
          outputPath: out,
        }),
        {
          durationSec: 1,
          outputPath: out,
        },
      )
      const decoded = r.ok ? await countFrames(out) : -1
      result =
        decoded === end - start
          ? { keyframes, copyable: true, reason: null }
          : {
              keyframes,
              copyable: false,
              reason: `Copying this ${info.videoCodec.toUpperCase()} video without re-encoding would drop frames at the cuts (it uses open GOPs). Use re-encode.`,
            }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  await writeAtomic(cache, JSON.stringify(result))
  return result
}

/** The nearest keyframe to a frame (ties go to the earlier one). */
export function nearestKeyframe(frame: number, keyframes: number[]): number {
  let best = keyframes[0] ?? 0
  for (const k of keyframes) if (Math.abs(k - frame) < Math.abs(best - frame)) best = k
  return best
}

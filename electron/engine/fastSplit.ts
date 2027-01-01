import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { FpsFraction, MediaInfo } from '@shared/media'
import type { KeyframeInfo } from '@shared/export'
import { appDir } from './appDirs'
import { writeAtomic } from './cacheFiles'
import { binaryPath } from './binaries'
import { countBefore, readPackets, type PacketTable } from './packets'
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

/** How exactly each keyframe is found and copied; the window only needs `KeyframeInfo`. */
export interface CopyAnalysis extends KeyframeInfo {
  /** Per keyframe: its index among the video's frames as stored, and its time after the first frame. */
  index: number[]
  times: number[]
  /** All frames stored, and the video's length in seconds. */
  total: number
  length: number
  /** Added to every seek (see SEEK_BACK). */
  seekShift: number
  /** Per keyframe: the sizes of its first packets, to recognise it in a part. Null when copying changes them. */
  sizes: number[][] | null
}

/** One part's cut, from the analysis. */
export interface CopyCut {
  /** Seconds after the video's first frame, and how long. */
  start: number
  length: number
  /** Frames stored between the cuts: a recording that dropped a few has fewer than its length says. */
  frames: number
  sizes: number[] | null
}

/**
 * ffmpeg starts a stream copy 3/23 s earlier than asked in containers it can't seek by display time (Matroska)
 * when the video has B-frames; that lands on the keyframe before. Asking this much later cancels it.
 */
const SEEK_BACK = 3 / 23

/** Pure: the keyframes' frame numbers: their place on the even grid of the average frame rate. */
export function keyframeNumbers(table: PacketTable, fps: FpsFraction): number[] {
  return table.keys.map((k) => Math.round(((k.pts - table.pts[0]!) * fps.num) / fps.den))
}

/** Pure: the cut for frames [startFrame, endFrame), or null when one isn't on a keyframe. */
export function copyCut(
  a: CopyAnalysis,
  startFrame: number,
  endFrame: number,
  frameCount: number,
): CopyCut | null {
  const from = a.keyframes.indexOf(startFrame)
  const to = endFrame >= frameCount ? a.keyframes.length : a.keyframes.indexOf(endFrame)
  if (from < 0 || to <= from) return null
  const start = a.times[from]!
  return {
    start,
    length: (a.times[to] ?? a.length) - start,
    frames: (a.index[to] ?? a.total) - a.index[from]!,
    sizes: a.sizes?.[from] ?? null,
  }
}

/** Pure: ffmpeg args for a stream copy of a cut that starts and ends on keyframes (PLAN rev. 4). */
export function buildCopyArgs(job: {
  sourcePath: string
  fps: FpsFraction
  cut: Pick<CopyCut, 'start' | 'length' | 'frames'>
  includeAudio: boolean
  outputPath: string
  /** `KeyframeInfo.videoStartOffset`: where frame 0 is, from the file's start. */
  videoStartOffset?: number
  seekShift?: number
}): string[] {
  const { start, length, frames } = job.cut
  if (frames <= 0) throw new Error('A part must contain at least one frame')
  const micro = (sec: number) => Number(sec.toFixed(6))
  const shift = job.seekShift ?? 0
  // Seeking half a frame past the keyframe makes the demuxer start exactly at that keyframe.
  // Frames count from the video's first frame; the seek is from the file's start.
  const seek = micro(start + (job.videoStartOffset ?? 0) + (0.5 * job.fps.den) / job.fps.num + shift)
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
    String(micro(length - shift)),
    '-avoid_negative_ts',
    'make_zero',
    ...(job.includeAudio ? [] : ['-an']),
    '-movflags',
    '+faststart',
    job.outputPath,
  ]
}

/** The checksum of one decoded video frame: the first of `path`, or frame `n` (presentation order). */
async function frameHash(path: string, n = 0): Promise<string> {
  const out = await run(binaryPath('ffmpeg'), [
    '-v',
    'error',
    '-i',
    path,
    '-map',
    '0:v:0',
    ...(n > 0 ? ['-vf', `select=eq(n\\,${n})`] : []),
    '-frames:v',
    '1',
    '-f',
    'framemd5',
    '-',
  ])
  const line = out.split('\n').find((l) => l.trim() && !l.startsWith('#'))
  return line?.split(',').pop()?.trim() ?? ''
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

/** Sizes of the first `n` video packets. */
async function firstPacketSizes(path: string, n: number): Promise<number[]> {
  const out = await run(binaryPath('ffprobe'), [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-read_intervals',
    `%+#${n}`,
    '-show_entries',
    'packet=size',
    '-of',
    'csv=p=0',
    path,
  ])
  return out
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => parseInt(l, 10))
}

/** True when a copied part starts with the keyframe it was cut at. */
export async function startsWith(path: string, sizes: number[]): Promise<boolean> {
  const got = await firstPacketSizes(path, sizes.length)
  return sizes.every((size, i) => got[i] === size)
}

/**
 * Keyframes + whether stream copy is exact for this file. Checked empirically: one GOP is copied and its
 * decoded frames counted. Open-GOP HEVC (x265's default) loses frames at cuts, so it is refused.
 */
export async function analyseKeyframes(path: string, info: MediaInfo): Promise<CopyAnalysis> {
  const { mtimeMs, size } = await stat(path)
  const key = createHash('sha1').update(`${path}|${mtimeMs}|${size}|kf3`).digest('hex')
  const cache = join(await appDir('analysis'), `${key}.keyframes.json`)
  try {
    return JSON.parse(await readFile(cache, 'utf8')) as CopyAnalysis
  } catch {
    /* not analysed yet */
  }

  const table = await readPackets(path)
  const first = table.pts[0] ?? 0
  const numbers = keyframeNumbers(table, info.fps)
  const keys = table.keys
    .map((k, i) => ({ ...k, frame: numbers[i]! }))
    .filter((k, i) => k.frame < info.frameCount && k.frame !== numbers[i - 1])
  const result: CopyAnalysis = {
    keyframes: keys.map((k) => k.frame),
    copyable: false,
    reason: null,
    videoStartOffset: info.videoStart ?? 0,
    index: keys.map((k) => countBefore(table.pts, k.pts)),
    times: keys.map((k) => Number((k.pts - first).toFixed(6))),
    total: table.pts.length,
    length: table.end - first,
    seekShift: 0,
    sizes: keys.map((k) => k.sizes),
  }

  if (keys.length < 2) {
    result.reason = 'This video has only one keyframe, so it can only be cut by re-encoding.'
  } else if (keys[0]!.frame !== 0) {
    result.reason =
      'This video doesn’t start on a keyframe (it was trimmed without re-encoding), so it can only be cut by re-encoding.'
  } else {
    // Matroska may need the later seek; whichever it is, the same check decides.
    const shifts = /\.(mkv|webm)$/i.test(path) ? [0, SEEK_BACK] : [0]
    for (const seekShift of shifts) {
      result.seekShift = seekShift
      result.copyable = await checkCopy(path, info, result, key)
      if (result.copyable) break
    }
    if (!result.copyable)
      result.reason = `Copying this ${info.videoCodec.toUpperCase()} video without re-encoding wouldn't cut at the exact frames (open GOPs, or timestamps that don't line up). Use re-encode.`
  }
  await writeAtomic(cache, JSON.stringify(result))
  return result
}

/**
 * Copies the GOP at the second keyframe and checks that no frame is lost and that it starts on the right one.
 * Never the first GOP: a seek that lands a keyframe early can't be seen there, and part 2 would be part 1
 * again. Also finds out whether the sound can be copied, and whether packet sizes survive the copy.
 */
async function checkCopy(path: string, info: MediaInfo, a: CopyAnalysis, key: string): Promise<boolean> {
  const cut = copyCut(a, a.keyframes[1]!, a.keyframes[2] ?? info.frameCount, info.frameCount)!
  const dir = join(await appDir('tmp'), `copycheck-${key}`)
  await mkdir(dir, { recursive: true })
  const out = join(dir, 'gop.mp4')
  const copy = async (includeAudio: boolean) =>
    (
      await runFfmpeg(
        buildCopyArgs({
          sourcePath: path,
          fps: info.fps,
          cut,
          includeAudio,
          outputPath: out,
          videoStartOffset: a.videoStartOffset,
          seekShift: a.seekShift,
        }),
        { durationSec: 1, outputPath: out },
      )
    ).ok
  try {
    a.audioCopyable = await copy(info.hasAudio)
    if (!a.audioCopyable && !(info.hasAudio && (await copy(false)))) return false
    // It must also start on the right frame (a seek landing a keyframe early copies the wrong part
    // with the right number of frames).
    if ((await countFrames(out)) !== cut.frames) return false
    if ((await frameHash(out)) !== (await frameHash(path, a.index[1]))) return false
    if (cut.sizes && !(await startsWith(out, cut.sizes))) a.sizes = null
    return true
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The nearest keyframe to a frame (ties go to the earlier one). */
export function nearestKeyframe(frame: number, keyframes: number[]): number {
  let best = keyframes[0] ?? 0
  for (const k of keyframes) if (Math.abs(k - frame) < Math.abs(best - frame)) best = k
  return best
}

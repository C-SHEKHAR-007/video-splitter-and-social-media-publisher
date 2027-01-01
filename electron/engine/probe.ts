import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import type { ColorRange, ColorSpace, FpsFraction, Hdr, MediaInfo } from '@shared/media'
import { binaryPath } from './binaries'
import { readPackets, type PacketTable } from './packets'

interface FfprobeStream {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
  sample_aspect_ratio?: string
  r_frame_rate?: string
  avg_frame_rate?: string
  start_time?: string
  duration?: string
  nb_frames?: string
  color_space?: string
  color_range?: string
  color_transfer?: string
  side_data_list?: { side_data_type?: string; rotation?: number }[]
  tags?: { rotate?: string }
}

export interface FfprobeOutput {
  streams?: FfprobeStream[]
  format?: { start_time?: string; duration?: string; size?: string }
}

export class ProbeError extends Error {}

function parseFraction(value: string | undefined): FpsFraction | null {
  if (!value) return null
  const [n, d] = value.split('/').map(Number)
  if (!n || !d || !Number.isFinite(n) || !Number.isFinite(d)) return null
  return { num: n, den: d }
}

function parseRatio(value: string | undefined): number {
  const f = parseFraction(value?.replace(':', '/'))
  return f ? f.num / f.den : 1
}

function rotationOf(stream: FfprobeStream): number {
  const matrix = stream.side_data_list?.find((d) => typeof d.rotation === 'number')
  const degrees = matrix?.rotation ?? Number(stream.tags?.rotate ?? 0)
  return ((Math.round(degrees) % 360) + 360) % 360
}

function colorSpaceOf(value: string | undefined): ColorSpace {
  switch (value) {
    case 'bt709':
      return 'bt709'
    case 'smpte170m':
    case 'bt470bg':
    case 'bt601':
      return 'bt601'
    case 'bt2020nc':
    case 'bt2020c':
      return 'bt2020'
    default:
      return 'unknown'
  }
}

function hdrOf(transfer: string | undefined): Hdr {
  if (transfer === 'arib-std-b67') return 'hlg'
  if (transfer === 'smpte2084') return 'pq'
  return null
}

function colorRangeOf(value: string | undefined): ColorRange {
  return value === 'tv' || value === 'pc' ? value : 'unknown'
}

function videoStream(json: FfprobeOutput): FfprobeStream | undefined {
  return json.streams?.find((s) => s.codec_type === 'video' && s.width && s.height)
}

/** Above this, ffprobe's rate is a container's timestamp resolution (WebM: 1000), not a frame rate. */
const MAX_FPS = 120

/**
 * The frame rate and count of a video whose packets were read. Frames are an even grid over its real
 * length: a screen recording that skips frames while nothing moves has fewer packets than frames.
 */
function frameGrid(
  { pts, end }: PacketTable,
  nominal: FpsFraction | null,
): { fps: FpsFraction; frameCount: number; duration: number; isVfr: boolean } | null {
  if (!pts.length) return null
  const gaps = new Float64Array(pts.length - 1)
  for (let i = 1; i < pts.length; i++) gaps[i - 1] = pts[i]! - pts[i - 1]!
  gaps.sort()
  let fps = nominal
  if (!fps || fps.num / fps.den > MAX_FPS) {
    const typical = gaps[gaps.length >> 1]
    fps = { num: Math.round(1000 * Math.min(MAX_FPS, typical ? 1 / typical : 30)), den: 1000 }
  }
  const interval = fps.den / fps.num
  // A last frame without a length of its own lasts one frame.
  const duration = Math.max(end, pts.at(-1)! + (end > pts.at(-1)! ? 0 : interval)) - pts[0]!
  const even = gaps.length === 0 || (gaps[0]! > interval * 0.4 && gaps.at(-1)! < interval * 1.6)
  const onGrid = Math.max(1, Math.round(duration / interval))
  const off = Math.abs(onGrid - pts.length)
  // Evenly spaced, but not at the rate ffprobe guessed from the first seconds: use the measured one.
  if (even && off / pts.length > 0.001) fps = { num: Math.round((1000 * pts.length) / duration), den: 1000 }
  if (even || off < 2) return { fps, frameCount: pts.length, duration, isVfr: false }
  return { fps, frameCount: onGrid, duration, isVfr: off / pts.length > 0.001 }
}

/** The average rate isn't the nominal one: a variable frame rate. */
function isUneven(video: FfprobeStream, fps: FpsFraction): boolean {
  const nominal = parseFraction(video.r_frame_rate)
  const average = fps.num / fps.den
  return nominal !== null && Math.abs(nominal.num / nominal.den - average) / average > 0.001
}

/** From the start of the file (where ffmpeg's seeks count from) to the video's first timestamp. */
function startOffset(json: FfprobeOutput, firstPts: number): number {
  const offset = firstPts - Number(json.format?.start_time)
  return offset > 0 ? Number(offset.toFixed(6)) : 0
}

/** Pure: turns ffprobe JSON (and the video's packets, when they were read) into MediaInfo (PLAN §5). */
export function parseProbe(json: FfprobeOutput, sizeBytes: number, packets?: PacketTable): MediaInfo {
  const streams = json.streams ?? []
  const video = videoStream(json)
  if (!video) throw new ProbeError('No video stream found')

  const nominal = parseFraction(video.avg_frame_rate) ?? parseFraction(video.r_frame_rate)
  const grid = packets ? frameGrid(packets, nominal) : null
  const fps = grid?.fps ?? nominal
  if (!fps) throw new ProbeError('Could not determine the frame rate')
  const fpsValue = fps.num / fps.den
  // Without a stored count the rates are only guesses: what the packets show decides.
  const isVfr = (!grid || Number(video.nb_frames) > 0) && isUneven(video, fps) ? true : !!grid?.isVfr

  const duration = grid?.duration ?? Number(video.duration ?? json.format?.duration ?? NaN)
  if (!Number.isFinite(duration) || duration <= 0) throw new ProbeError('Could not determine the duration')

  const nbFrames = Number(video.nb_frames)
  const frameCount =
    grid?.frameCount ??
    (Number.isInteger(nbFrames) && nbFrames > 0 ? nbFrames : Math.floor(duration * fpsValue))

  // Display size: apply the pixel aspect ratio, then swap for 90°/270° rotation.
  const sar = parseRatio(video.sample_aspect_ratio)
  let width = Math.round(video.width! * (sar > 0 ? sar : 1))
  let height = video.height!
  if (rotationOf(video) % 180 === 90) [width, height] = [height, width]

  return {
    width,
    height,
    duration,
    fps,
    frameCount,
    isVfr,
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
    videoCodec: video.codec_name ?? 'unknown',
    colorSpace: colorSpaceOf(video.color_space),
    colorRange: colorRangeOf(video.color_range),
    hdr: hdrOf(video.color_transfer),
    sizeBytes: Number(json.format?.size ?? sizeBytes) || sizeBytes,
    videoStart: startOffset(json, packets?.pts[0] ?? Number(video.start_time)),
  }
}

function ffprobe(args: string[]): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(binaryPath('ffprobe'), args)
    let out = ''
    let err = ''
    child.stdout.on('data', (d: Buffer) => (out += d.toString()))
    child.stderr.on('data', (d: Buffer) => (err += d.toString()))
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0 ? resolve(out) : reject(new ProbeError(err.trim() || `ffprobe exited with ${code}`)),
    )
  })
}

/**
 * Is the container's frame count missing (MKV, WebM) or not to be trusted? A file trimmed without re-encoding
 * counts its hidden frames too, and with a variable frame rate the stated length can end before the last frame.
 */
function needsPackets(video: FfprobeStream): boolean {
  const count = Number(video.nb_frames)
  if (!(count > 0)) return true
  const fps = parseFraction(video.avg_frame_rate)
  const duration = Number(video.duration)
  if (!fps || !(duration > 0)) return false
  return isUneven(video, fps) || Math.abs(count - (duration * fps.num) / fps.den) > 1.5
}

/** Videos whose packets had to be read (the whole file): once per file version, not at every look. */
const read = new Map<string, Promise<MediaInfo>>()

export async function probe(path: string): Promise<MediaInfo> {
  const { size, mtimeMs } = await stat(path)
  const key = `${path}|${mtimeMs}|${size}`
  const known = read.get(key)
  if (known) return { ...(await known) }
  const json = JSON.parse(
    await ffprobe(['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path]),
  ) as FfprobeOutput
  const video = videoStream(json)
  if (!video || !needsPackets(video)) return parseProbe(json, size)
  const info = read.get(key) ?? readPackets(path).then((packets) => parseProbe(json, size, packets))
  read.set(key, info)
  info.catch(() => read.delete(key))
  return { ...(await info) }
}

const starts = new Map<string, Promise<number>>()

/** `MediaInfo.videoStart` alone, from the headers; remembered per file version (`key`). */
export function videoStartOf(path: string, key: string): Promise<number> {
  const known = starts.get(key)
  if (known) return known
  const entries = 'format=start_time:stream=codec_type,width,height,start_time'
  const start = ffprobe(['-v', 'error', '-print_format', 'json', '-show_entries', entries, path]).then(
    (out) => {
      const json = JSON.parse(out) as FfprobeOutput
      return startOffset(json, Number(videoStream(json)?.start_time))
    },
  )
  starts.set(key, start)
  start.catch(() => starts.delete(key))
  return start
}

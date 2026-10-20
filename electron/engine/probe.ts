import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import type { ColorRange, ColorSpace, FpsFraction, Hdr, MediaInfo } from '@shared/media'
import { binaryPath } from './binaries'

interface FfprobeStream {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
  sample_aspect_ratio?: string
  r_frame_rate?: string
  avg_frame_rate?: string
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
  format?: { duration?: string; size?: string }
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

/** Pure: turns ffprobe JSON into MediaInfo (PLAN §5). */
export function parseProbe(json: FfprobeOutput, sizeBytes: number): MediaInfo {
  const streams = json.streams ?? []
  const video = streams.find((s) => s.codec_type === 'video' && s.width && s.height)
  if (!video) throw new ProbeError('No video stream found')

  const fps = parseFraction(video.avg_frame_rate) ?? parseFraction(video.r_frame_rate)
  if (!fps) throw new ProbeError('Could not determine the frame rate')
  const rFps = parseFraction(video.r_frame_rate)
  const fpsValue = fps.num / fps.den
  const isVfr = rFps !== null && Math.abs(rFps.num / rFps.den - fpsValue) / fpsValue > 0.001

  const duration = Number(video.duration ?? json.format?.duration ?? NaN)
  if (!Number.isFinite(duration) || duration <= 0) throw new ProbeError('Could not determine the duration')

  const nbFrames = Number(video.nb_frames)
  const frameCount = Number.isInteger(nbFrames) && nbFrames > 0 ? nbFrames : Math.floor(duration * fpsValue)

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

/** Pure: frame count and duration from `packet=pts_time,duration_time` CSV of the video stream. */
export function packetStats(csv: string): { frames: number; duration: number } | null {
  const rows = csv
    .split('\n')
    .map((l) => l.trim().split(','))
    .filter((r) => r[0] && r[0] !== 'N/A')
  if (!rows.length) return null
  const pts = rows.map((r) => Number(r[0]))
  const last = rows.reduce((best, r) => (Number(r[0]) > Number(best[0]) ? r : best))
  const lastDur = Number(last[1])
  const duration = Math.max(...pts) - Math.min(...pts) + (Number.isFinite(lastDur) ? lastDur : 0)
  return { frames: rows.length, duration }
}

export async function probe(path: string): Promise<MediaInfo> {
  const { size } = await stat(path)
  const json = JSON.parse(
    await ffprobe(['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path]),
  ) as FfprobeOutput
  // Containers without a per-stream frame count (MKV, WebM — and streamed WebM with no duration at all):
  // count the video packets. MKV's format duration is the longest stream, which can be the audio.
  const video = json.streams?.find((s) => s.codec_type === 'video' && s.width && s.height)
  if (video && !(Number(video.nb_frames) > 0)) {
    const stats = packetStats(
      await ffprobe([
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'packet=pts_time,duration_time',
        '-of',
        'csv=p=0',
        path,
      ]),
    )
    if (stats) {
      video.nb_frames = String(stats.frames)
      video.duration = String(stats.duration)
    }
  }
  return parseProbe(json, size)
}

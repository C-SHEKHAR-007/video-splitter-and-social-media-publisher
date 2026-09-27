import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const FIXTURES = join(__dirname, '..', 'fixtures')
export const fixture = (name: string) => join(FIXTURES, name)

export function ensureFixtures(): void {
  if (!existsSync(fixture('burned_1080p2997.mp4'))) {
    execFileSync('bash', [join(__dirname, '..', '..', 'scripts', 'make-fixtures.sh')], { stdio: 'inherit' })
  }
}

/** Decodes one frame (by index) to raw pixels, explicitly as BT.709 limited → RGB. */
export function frameRaw(
  file: string,
  index: number,
  opts: { crop?: [number, number, number, number]; scale?: [number, number]; gray?: boolean } = {},
): Buffer {
  // Convert to RGB before cropping: a 1-px crop in yuv420p would round to zero width.
  const vf = [`select=eq(n\\,${index})`]
  if (opts.scale) vf.push(`scale=${opts.scale[0]}:${opts.scale[1]}:flags=bilinear`)
  vf.push(`scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=${opts.gray ? 'gray' : 'rgb24'}`)
  if (opts.crop) vf.push(`crop=${opts.crop.join(':')}`)
  const r = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-vf', vf.join(','), '-frames:v', '1', '-f', 'rawvideo', '-'],
    {
      maxBuffer: 64 * 1024 * 1024,
    },
  )
  if (r.status !== 0) throw new Error(r.stderr.toString())
  return r.stdout
}

export function pixel(file: string, index: number, x: number, y: number): [number, number, number] {
  const b = frameRaw(file, index, { crop: [1, 1, x, y] })
  return [b[0]!, b[1]!, b[2]!]
}

export function mse(a: Buffer, b: Buffer): number {
  if (a.length !== b.length) throw new Error(`size mismatch ${a.length} vs ${b.length}`)
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += (a[i]! - b[i]!) ** 2
  return sum / a.length
}

export interface StreamInfo {
  codec_type: string
  codec_name?: string
  nb_frames?: string
  duration?: string
  width?: number
  height?: number
  color_space?: string
  r_frame_rate?: string
}

export function streams(file: string): StreamInfo[] {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file]).toString()
  return (JSON.parse(out) as { streams: StreamInfo[] }).streams
}

/** A frame PNG like the renderer makes: #101010 background, transparent video hole, #FF0050 box. */
export function makeFramePng(out: string, hole: { y: number; height: number }): void {
  const bottom = hole.y + hole.height - 1
  const graph =
    `color=c=0x101010:s=1080x1920,format=rgba,` +
    `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(between(Y,${hole.y},${bottom}),0,255)'[bg];` +
    `color=c=0xFF0050:s=400x200,format=rgba[box];[bg][box]overlay=100:100:format=rgb,format=rgba`
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'nullsrc=s=16x16',
    '-filter_complex',
    graph,
    '-frames:v',
    '1',
    out,
  ])
}

/** Peak level (dBFS) of an audio window, via ffmpeg astats. */
export function audioPeakDb(file: string, start: number, duration: number): number {
  const r = spawnSync(
    'ffmpeg',
    ['-v', 'info', '-i', file, '-af', `atrim=${start}:${start + duration},astats`, '-f', 'null', '-'],
    { encoding: 'utf8' },
  )
  const m = /Overall[\s\S]*?Peak level dB:\s*(-?[\d.]+|-inf)/.exec(r.stderr)
  if (!m) throw new Error(`No astats output:\n${r.stderr.slice(-800)}`)
  return m[1] === '-inf' ? -Infinity : Number(m[1])
}

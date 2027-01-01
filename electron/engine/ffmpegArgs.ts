import type { Encoder, Quality } from '@shared/export'
import type { ColorSpace, FpsFraction, Hdr } from '@shared/media'

export type { Quality }

export interface RenderJobInput {
  source: {
    path: string
    fps: FpsFraction
    height: number
    colorSpace: ColorSpace
    hasAudio: boolean
    hdr?: Hdr
    /** `MediaInfo.videoStart`: where frame 0 is, from the file's start. */
    videoStart?: number
  }
  startFrame: number
  /** Exclusive. */
  endFrame: number
  output: { width: number; height: number; fps: FpsFraction | null } // null = source fps
  /** Where the video goes in output pixels (from computeLayout). */
  videoRect: { x: number; y: number; width: number; height: number }
  /** Background + layers with a transparent hole over videoRect (PLAN §6). */
  framePngPath: string
  outputPath: string
  quality: Quality
  includeAudio: boolean
  audioFades: boolean
  /** Defaults to libx264. */
  encoder?: Encoder
}

const X264: Record<Quality, { preset: string; crf: number }> = {
  fast: { preset: 'veryfast', crf: 23 },
  balanced: { preset: 'medium', crf: 20 },
  high: { preset: 'slow', crf: 18 },
}

const NVENC: Record<Quality, { preset: string; cq: number }> = {
  fast: { preset: 'p3', cq: 25 },
  balanced: { preset: 'p5', cq: 22 },
  high: { preset: 'p7', cq: 19 },
}

function videoCodecArgs(encoder: Encoder, quality: Quality): string[] {
  if (encoder === 'h264_nvenc') {
    const { preset, cq } = NVENC[quality]
    return [
      '-c:v',
      'h264_nvenc',
      '-preset',
      preset,
      '-tune',
      'hq',
      '-rc',
      'vbr',
      '-cq',
      String(cq),
      '-b:v',
      '0',
      '-profile:v',
      'high',
    ]
  }
  if (encoder !== 'libx264') throw new Error(`Encoder not supported: ${encoder}`)
  const { preset, crf } = X264[quality]
  return ['-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-profile:v', 'high']
}

const FADE = 0.01

function seconds(frames: number, fps: FpsFraction): number {
  return (frames * fps.den) / fps.num
}

function num(value: number): string {
  return Number(value.toFixed(6)).toString()
}

function fraction(fps: FpsFraction): string {
  return `${fps.num}/${fps.den}`
}

/**
 * HDR (HLG/PQ, BT.2020) → SDR BT.709 before anything else. Mobius with a 0.5 knee keeps SDR-range
 * colours exact (measured: SMPTE bars 190 → 190) and rolls off brighter highlights smoothly.
 */
export function toneMapFilter(hdr: Exclude<Hdr, null>): string {
  const tin = hdr === 'hlg' ? 'arib-std-b67' : 'smpte2084'
  return (
    `zscale=tin=${tin}:pin=bt2020:min=bt2020nc:rin=tv:t=linear:npl=100,format=gbrpf32le,` +
    `zscale=p=bt709,tonemap=tonemap=mobius:param=0.5:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p`
  )
}

/** Untagged sources: assume HD is BT.709 and SD is BT.601 (PLAN §7.2). */
export function sourceMatrix(colorSpace: ColorSpace, height: number): 'bt709' | 'bt601' | 'bt2020' {
  if (colorSpace !== 'unknown') return colorSpace
  return height >= 720 ? 'bt709' : 'bt601'
}

/** How many frames the part's file holds (they differ from the source's when the frame rate changes). */
export function outputFrames(
  job: Pick<RenderJobInput, 'source' | 'startFrame' | 'endFrame' | 'output'>,
): number {
  const outFps = job.output.fps ?? job.source.fps
  const duration = seconds(job.endFrame - job.startFrame, job.source.fps)
  return Math.max(1, Math.round(duration * (outFps.num / outFps.den)))
}

/** Pure: the full ffmpeg argument list for one part (PLAN §7.2). Never a shell string. */
export function buildFfmpegArgs(job: RenderJobInput): string[] {
  const { source, output, videoRect: v } = job
  const frames = job.endFrame - job.startFrame
  if (frames <= 0) throw new Error('A part must contain at least one frame')

  const start = (source.videoStart ?? 0) + seconds(job.startFrame, source.fps)
  const duration = seconds(frames, source.fps)
  const outFps = output.fps ?? source.fps
  const outFrames = outputFrames(job)
  // After tone mapping an HDR source it is BT.709. A BT.2020 source that isn't HDR needs its colours
  // (primaries), not just its matrix, brought to BT.709, or the output tagged BT.709 looks shifted.
  const sdr2020 = !source.hdr && sourceMatrix(source.colorSpace, source.height) === 'bt2020'
  const matrix = source.hdr || sdr2020 ? 'bt709' : sourceMatrix(source.colorSpace, source.height)
  const toneMap = source.hdr
    ? `${toneMapFilter(source.hdr)},`
    : sdr2020
      ? 'zscale=pin=bt2020:min=bt2020nc:tin=bt709:rin=tv:p=bt709:m=bt709:t=bt709:r=tv,format=yuv420p,'
      : ''
  const withAudio = job.includeAudio

  // A zoomed video can extend past the canvas; crop to the visible part before padding (PLAN §7.2).
  const left = Math.max(0, v.x)
  const top = Math.max(0, v.y)
  const visibleW = Math.min(v.x + v.width, output.width) - left
  const visibleH = Math.min(v.y + v.height, output.height) - top
  if (visibleW <= 0 || visibleH <= 0) throw new Error('The video is entirely outside the canvas')
  const crop =
    visibleW < v.width || visibleH < v.height
      ? `crop=${visibleW}:${visibleH}:${left - v.x}:${top - v.y},`
      : ''

  // The cut is made here, not by the seek (-noaccurate_seek keeps the frames from the keyframe before it):
  // a frame that was already on screen at the cut (variable frame rate) fills the part's first frames.
  // Dropping it left the part without a picture there, and with as many frames of the next part at its end.
  // It ends here too: with -frames:v, ffmpeg before 5 stops the sound the moment the last frame is written.
  const video = [
    `[0:v]fps=${fraction(outFps)}:start_time=0,trim=end_frame=${outFrames},${toneMap}` +
      `scale=${v.width}:${v.height}:flags=lanczos:in_color_matrix=${matrix}:out_color_matrix=bt709:out_range=tv,` +
      `${crop}setsar=1,format=yuv420p,pad=${output.width}:${output.height}:${left}:${top}:black[vid]`,
    `[1:v]format=rgba,scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[ov]`,
    `[vid][ov]overlay=0:0:eof_action=repeat:format=yuv420,format=yuv420p[vout]`,
  ]

  // The design is one still image: "%d" in a folder name ("Sale 50%done") must not read as a numbered
  // image sequence.
  const inputs = [
    '-noaccurate_seek',
    '-ss',
    num(start),
    '-i',
    source.path,
    '-f',
    'image2',
    '-pattern_type',
    'none',
    '-i',
    job.framePngPath,
  ]
  const filters = [...video]
  const maps = ['-map', '[vout]']

  if (withAudio) {
    let audioIn = '[0:a]'
    if (!source.hasAudio) {
      inputs.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo')
      audioIn = '[2:a]'
    }
    // Audio must end where the video ends. With a frame-rate change the output is outFrames at outFps,
    // which can be shorter than the source range (300 frames at 30 fps = 10.000 s vs 10.010 s at 29.97);
    // trimming to the source length let the muxer cut the fade-out off, leaving a click.
    const audioDur = output.fps ? (outFrames * outFps.den) / outFps.num : duration
    const fades =
      job.audioFades && audioDur > FADE * 2
        ? `,afade=t=in:d=${FADE},afade=t=out:st=${num(audioDur - FADE)}:d=${FADE}`
        : ''
    // Kept on the video's clock: audio that starts after the part does (a source whose sound begins late)
    // is padded with silence from 0, not pulled forward; then cut by timestamp to the video's length.
    // apad: sound that ends before the video does goes on as silence (a part after it has none at all,
    // which would stop ffmpeg). asetnsamples: ffmpeg 4.4's AAC encoder refuses the larger padding frames.
    filters.push(
      `${audioIn}atrim=start=0,aresample=48000:async=1:first_pts=0,apad,atrim=end=${num(audioDur)}${fades},asetpts=PTS-STARTPTS,asetnsamples=n=1024:p=0[aout]`,
    )
    maps.push('-map', '[aout]')
  }

  const head = ['-hide_banner', '-loglevel', 'warning', '-y', '-nostats', '-progress', 'pipe:1']
  const graph = ['-filter_complex', filters.join(';')]

  return [
    ...head,
    ...inputs,
    ...graph,
    ...maps,
    ...videoCodecArgs(job.encoder ?? 'libx264', job.quality),
    '-pix_fmt',
    'yuv420p',
    '-g',
    String(Math.round((outFps.num / outFps.den) * 2)),
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-color_range',
    'tv',
    ...(withAudio ? ['-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2'] : ['-an']),
    '-movflags',
    '+faststart',
    job.outputPath,
  ]
}

/** Seconds of output the job produces; progress is measured against this. */
export function jobDuration(job: RenderJobInput): number {
  return seconds(job.endFrame - job.startFrame, job.source.fps)
}

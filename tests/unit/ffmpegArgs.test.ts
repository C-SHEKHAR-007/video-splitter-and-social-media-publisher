import { describe, expect, it } from 'vitest'
import {
  buildFfmpegArgs,
  jobDuration,
  sourceMatrix,
  type RenderJobInput,
} from '../../electron/engine/ffmpegArgs'

const base: RenderJobInput = {
  source: {
    path: '/videos/drama ep1.mp4',
    fps: { num: 30000, den: 1001 },
    height: 1080,
    colorSpace: 'bt709',
    hasAudio: true,
  },
  startFrame: 300,
  endFrame: 600,
  output: { width: 1080, height: 1920, fps: null },
  videoRect: { x: 0, y: 656, width: 1080, height: 608 },
  framePngPath: '/tmp/frame_01.png',
  outputPath: '/out/drama_part_01.mp4',
  quality: 'balanced',
  includeAudio: true,
  audioFades: true,
}

const arg = (args: string[], flag: string) => args[args.indexOf(flag) + 1]

describe('buildFfmpegArgs', () => {
  it('matches the verified command for a 29.97 fps part (PLAN §7.2)', () => {
    expect(buildFfmpegArgs(base)).toMatchSnapshot()
  })

  it('passes paths as single arguments, never through a shell', () => {
    const args = buildFfmpegArgs(base)
    expect(args).toContain('/videos/drama ep1.mp4')
    expect(args.at(-1)).toBe('/out/drama_part_01.mp4')
  })

  it('seeks to the exact start frame and bounds the part by frame count', () => {
    const args = buildFfmpegArgs(base)
    expect(arg(args, '-ss')).toBe('10.01')
    expect(arg(args, '-filter_complex')).toContain('fps=30000/1001:start_time=0,trim=end_frame=300,')
    // -frames:v would make ffmpeg 4.4 stop the sound with the last frame.
    expect(args).not.toContain('-frames:v')
  })

  it('counts from the video’s first frame when it starts after the file does', () => {
    const args = buildFfmpegArgs({ ...base, source: { ...base.source, videoStart: 0.023 } })
    expect(arg(args, '-ss')).toBe('10.033')
  })

  it('keeps the video as the overlay main input (fix F9)', () => {
    const graph = arg(buildFfmpegArgs(base), '-filter_complex')!
    expect(graph).toContain('[vid][ov]overlay=0:0:eof_action=repeat')
    expect(graph).toContain('pad=1080:1920:0:656:black[vid]')
  })

  it('converts every RGB input to BT.709 and tags the output (fix F1)', () => {
    const args = buildFfmpegArgs(base)
    const graph = arg(args, '-filter_complex')!
    expect(graph).toContain('[1:v]format=rgba,scale=out_color_matrix=bt709:out_range=tv')
    expect(graph).toContain('in_color_matrix=bt709:out_color_matrix=bt709:out_range=tv')
    expect(arg(args, '-colorspace')).toBe('bt709')
    expect(arg(args, '-color_range')).toBe('tv')
    expect(args).not.toContain('-level')
    expect(args).not.toContain('-loop')
  })

  it('fades audio in and out by 10 ms', () => {
    const graph = arg(buildFfmpegArgs(base), '-filter_complex')!
    expect(graph).toContain(
      '[0:a]atrim=start=0,aresample=48000:async=1:first_pts=0,apad,atrim=end=10.01,afade=t=in:d=0.01,afade=t=out:st=10:d=0.01',
    )
  })

  it('omits fades when disabled', () => {
    const graph = arg(buildFfmpegArgs({ ...base, audioFades: false }), '-filter_complex')!
    expect(graph).not.toContain('afade')
  })

  it('drops audio entirely when excluded', () => {
    const args = buildFfmpegArgs({ ...base, includeAudio: false })
    expect(args).toContain('-an')
    expect(arg(args, '-filter_complex')).not.toContain('[aout]')
  })

  it('adds a silent track for a source without audio', () => {
    const args = buildFfmpegArgs({ ...base, source: { ...base.source, hasAudio: false } })
    expect(args.join(' ')).toContain('-f lavfi -i anullsrc=r=48000:cl=stereo')
    expect(arg(args, '-filter_complex')).toContain('[2:a]atrim=start=0,aresample=48000')
  })

  it('resamples the frame count when the export fps differs', () => {
    const args = buildFfmpegArgs({ ...base, output: { ...base.output, fps: { num: 60, den: 1 } } })
    expect(arg(args, '-filter_complex')).toContain('[0:v]fps=60/1:start_time=0,trim=end_frame=601,')
    expect(arg(args, '-g')).toBe('120')
  })

  it('maps quality presets', () => {
    expect(arg(buildFfmpegArgs({ ...base, quality: 'fast' }), '-preset')).toBe('veryfast')
    expect(arg(buildFfmpegArgs({ ...base, quality: 'high' }), '-crf')).toBe('18')
  })

  it('crops a zoomed video to the canvas before padding', () => {
    const graph = arg(
      buildFfmpegArgs({ ...base, videoRect: { x: -270, y: 504, width: 1620, height: 912 } }),
      '-filter_complex',
    )!
    expect(graph).toContain('scale=1620:912:')
    expect(graph).toContain('crop=1080:912:270:0,setsar=1,format=yuv420p,pad=1080:1920:0:504:black[vid]')
  })

  it('does not crop when the video fits', () => {
    expect(arg(buildFfmpegArgs(base), '-filter_complex')).not.toContain('crop=')
  })

  it('rejects a video entirely outside the canvas', () => {
    expect(() =>
      buildFfmpegArgs({ ...base, videoRect: { x: 2000, y: 0, width: 1080, height: 608 } }),
    ).toThrow()
  })

  it('uses NVENC constant-quality settings when asked', () => {
    const args = buildFfmpegArgs({ ...base, encoder: 'h264_nvenc' })
    expect(args.join(' ')).toContain(
      '-c:v h264_nvenc -preset p5 -tune hq -rc vbr -cq 22 -b:v 0 -profile:v high -pix_fmt yuv420p',
    )
    expect(args).not.toContain('libx264')
    // Same frame bounds and colour tagging as x264.
    expect(arg(args, '-filter_complex')).toContain('trim=end_frame=300,')
    expect(arg(args, '-colorspace')).toBe('bt709')
    expect(arg(buildFfmpegArgs({ ...base, encoder: 'h264_nvenc', quality: 'high' }), '-cq')).toBe('19')
  })

  it('refuses encoders it has no settings for', () => {
    expect(() => buildFfmpegArgs({ ...base, encoder: 'h264_vaapi' })).toThrow(/not supported/)
  })

  it('tone-maps HDR sources to BT.709 before scaling', () => {
    const graph = arg(
      buildFfmpegArgs({ ...base, source: { ...base.source, colorSpace: 'bt2020', hdr: 'hlg' } }),
      '-filter_complex',
    )!
    expect(graph).toContain('trim=end_frame=300,zscale=tin=arib-std-b67:pin=bt2020:min=bt2020nc')
    expect(graph.indexOf('zscale')).toBeLessThan(graph.indexOf('scale=1080:608'))
    expect(graph).toContain('tonemap=tonemap=mobius:param=0.5:desat=0')
    // Once tone-mapped the video is BT.709, not BT.2020.
    expect(graph).toContain('in_color_matrix=bt709:out_color_matrix=bt709')
    const pq = arg(buildFfmpegArgs({ ...base, source: { ...base.source, hdr: 'pq' } }), '-filter_complex')!
    expect(pq).toContain('zscale=tin=smpte2084')
  })

  it('leaves SDR sources without tone mapping', () => {
    expect(arg(buildFfmpegArgs(base), '-filter_complex')).not.toContain('tonemap')
  })

  it('rejects an empty part', () => {
    expect(() => buildFfmpegArgs({ ...base, endFrame: 300 })).toThrow()
  })

  it('reports the part duration in seconds', () => {
    expect(jobDuration(base)).toBeCloseTo(10.01, 6)
  })
})

describe('sourceMatrix', () => {
  it('uses tags when present and guesses by height otherwise', () => {
    expect(sourceMatrix('bt601', 1080)).toBe('bt601')
    expect(sourceMatrix('unknown', 1080)).toBe('bt709')
    expect(sourceMatrix('unknown', 720)).toBe('bt709')
    expect(sourceMatrix('unknown', 480)).toBe('bt601')
  })

  it('brings a BT.2020 (not HDR) source to BT.709 colours, not just its matrix', () => {
    const graph = arg(
      buildFfmpegArgs({ ...base, source: { ...base.source, colorSpace: 'bt2020' } }),
      '-filter_complex',
    )!
    expect(graph).toContain('zscale=pin=bt2020:min=bt2020nc:tin=bt709:rin=tv:p=bt709:m=bt709:t=bt709:r=tv')
    expect(graph).toContain('in_color_matrix=bt709')
  })
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseProbe, ProbeError, type FfprobeOutput } from '../../electron/engine/probe'

// Real ffprobe output captured from the generated fixtures (scripts/make-fixtures.sh).
const sample = (name: string) =>
  JSON.parse(readFileSync(join(__dirname, 'probe-samples', `${name}.json`), 'utf8')) as FfprobeOutput

describe('parseProbe', () => {
  it('reads the 29.97 fps burned-frame fixture exactly', () => {
    const info = parseProbe(sample('burned_1080p2997'), 0)
    expect(info).toMatchObject({
      width: 1920,
      height: 1080,
      fps: { num: 30000, den: 1001 },
      frameCount: 899,
      isVfr: false,
      hasAudio: true,
      videoCodec: 'h264',
      colorSpace: 'bt709',
      colorRange: 'tv',
      hdr: null,
    })
    expect(info.duration).toBeCloseTo(29.996, 3)
    expect(info.sizeBytes).toBeGreaterThan(0)
  })

  it('reads 720p 25 fps', () => {
    expect(parseProbe(sample('p720_25'), 0)).toMatchObject({
      width: 1280,
      height: 720,
      fps: { num: 25, den: 1 },
      frameCount: 250,
    })
  })

  it('detects a missing audio stream', () => {
    expect(parseProbe(sample('noaudio_1080p30'), 0).hasAudio).toBe(false)
  })

  it('detects variable frame rate and uses the average rate', () => {
    const info = parseProbe(sample('vfr_720p'), 0)
    expect(info.isVfr).toBe(true)
    expect(info.fps).toEqual({ num: 600, den: 29 })
    expect(info.frameCount).toBe(120)
  })

  it('swaps dimensions for a 90° rotated phone clip', () => {
    expect(parseProbe(sample('rotated_phone'), 0)).toMatchObject({ width: 1080, height: 1920 })
  })

  it('reports untagged color as unknown', () => {
    expect(parseProbe(sample('sd_4x3'), 0)).toMatchObject({ width: 640, height: 480, colorSpace: 'unknown' })
  })

  it('applies a non-square pixel aspect ratio', () => {
    const json = sample('sd_4x3')
    json.streams!.find((s) => s.codec_type === 'video')!.sample_aspect_ratio = '4:3'
    expect(parseProbe(json, 0)).toMatchObject({ width: 853, height: 480 })
  })

  it('falls back to duration × fps when nb_frames is missing', () => {
    const json = sample('p720_25')
    delete json.streams!.find((s) => s.codec_type === 'video')!.nb_frames
    expect(parseProbe(json, 0).frameCount).toBe(250)
  })

  it('reads a rotated HEVC phone clip', () => {
    expect(parseProbe(sample('phone_hevc'), 0)).toMatchObject({
      width: 1080,
      height: 1920,
      videoCodec: 'hevc',
      frameCount: 179,
      hdr: null,
    })
  })

  it('detects HLG HDR (iPhone style)', () => {
    expect(parseProbe(sample('hdr_hlg'), 0)).toMatchObject({
      videoCodec: 'hevc',
      colorSpace: 'bt2020',
      hdr: 'hlg',
    })
  })

  it('reports SDR sources as hdr: null', () => {
    expect(parseProbe(sample('burned_1080p2997'), 0).hdr).toBeNull()
  })

  it('rejects files without video', () => {
    expect(() => parseProbe({ streams: [{ codec_type: 'audio' }], format: { duration: '3' } }, 0)).toThrow(
      ProbeError,
    )
  })
})

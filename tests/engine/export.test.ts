import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildFfmpegArgs, jobDuration, type RenderJobInput } from '../../electron/engine/ffmpegArgs'
import { probe } from '../../electron/engine/probe'
import { runFfmpeg } from '../../electron/engine/runner'
import { ensureFixtures, fixture, frameRaw, makeFramePng, mse, pixel, streams } from './helpers'

const VIDEO = { x: 0, y: 656, width: 1080, height: 608 }
let dir: string
let framePng: string

beforeAll(() => {
  ensureFixtures()
  dir = mkdtempSync(join(tmpdir(), 'reel-engine-'))
  framePng = join(dir, 'frame.png')
  makeFramePng(framePng, VIDEO)
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

async function exportPart(
  source: string,
  startFrame: number,
  endFrame: number,
  patch: Partial<RenderJobInput> = {},
) {
  const info = await probe(source)
  const outputPath = join(dir, `${startFrame}-${endFrame}-${Math.random().toString(36).slice(2)}.mp4`)
  const job: RenderJobInput = {
    source: {
      path: source,
      fps: info.fps,
      height: info.height,
      colorSpace: info.colorSpace,
      hasAudio: info.hasAudio,
      hdr: info.hdr,
    },
    startFrame,
    endFrame,
    output: { width: 1080, height: 1920, fps: null },
    videoRect: VIDEO,
    framePngPath: framePng,
    outputPath,
    quality: 'fast',
    includeAudio: true,
    audioFades: true,
    ...patch,
  }
  const progress: number[] = []
  const result = await runFfmpeg(buildFfmpegArgs(job), {
    durationSec: jobDuration(job),
    outputPath,
    onProgress: (p) => progress.push(p.fraction),
  })
  return { result, outputPath, progress, job }
}

/** Which source frame (among candidates) best matches an output frame's video area. */
function bestMatch(output: string, outIndex: number, source: string, candidates: number[]): number {
  const out = frameRaw(output, outIndex, { crop: [VIDEO.width, VIDEO.height, VIDEO.x, VIDEO.y], gray: true })
  const scored = candidates.map((c) => ({
    c,
    err: mse(out, frameRaw(source, c, { scale: [VIDEO.width, VIDEO.height], gray: true })),
  }))
  return scored.sort((a, b) => a.err - b.err)[0]!.c
}

describe('export pipeline on the burned-frame fixture (frames 300–599)', () => {
  const src = fixture('burned_1080p2997.mp4')
  let out: string

  beforeAll(async () => {
    const { result, outputPath, progress } = await exportPart(src, 300, 600)
    expect(result.ok, result.stderrTail).toBe(true)
    expect(progress.at(-1)).toBe(1)
    out = outputPath
  })

  it('starts exactly on frame 300 and ends exactly on frame 599 (fix F4)', () => {
    expect(bestMatch(out, 0, src, [299, 300, 301])).toBe(300)
    expect(bestMatch(out, 299, src, [598, 599, 600])).toBe(599)
  })

  it('has 300 frames and 10.01 s of both video and audio', () => {
    const [video, audio] = [
      streams(out).find((s) => s.codec_type === 'video')!,
      streams(out).find((s) => s.codec_type === 'audio')!,
    ]
    expect(video.nb_frames).toBe('300')
    expect(Number(video.duration)).toBeCloseTo(10.01, 2)
    expect(Number(audio.duration)).toBeCloseTo(10.01, 1)
    expect(video.r_frame_rate).toBe('30000/1001')
  })

  it('is 1080×1920 and tagged BT.709', () => {
    const video = streams(out).find((s) => s.codec_type === 'video')!
    expect([video.width, video.height]).toEqual([1080, 1920])
    expect(video.color_space).toBe('bt709')
  })

  it('keeps overlay colors within ±3 (fix F1)', () => {
    const [r, g, b] = pixel(out, 0, 300, 200)
    expect(Math.abs(r - 255)).toBeLessThanOrEqual(3)
    expect(Math.abs(g - 0)).toBeLessThanOrEqual(3)
    expect(Math.abs(b - 80)).toBeLessThanOrEqual(3)
    const bg = pixel(out, 0, 540, 1800)
    for (const c of bg) expect(Math.abs(c - 16)).toBeLessThanOrEqual(3)
  })
})

describe('export color accuracy on SMPTE bars', () => {
  it('reproduces source bar colors within ±3', async () => {
    const src = fixture('bars_1080p30.mp4')
    const { result, outputPath } = await exportPart(src, 30, 60)
    expect(result.ok, result.stderrTail).toBe(true)
    // Sample the centres of the top row of bars; source coords scale by 1080/1920 into the video rect.
    for (const sx of [300, 540, 780, 1020, 1260, 1500]) {
      const expected = pixel(src, 30, sx, 200)
      const got = pixel(
        outputPath,
        0,
        Math.round((sx * 1080) / 1920),
        VIDEO.y + Math.round((200 * 608) / 1080),
      )
      for (let i = 0; i < 3; i++) expect(Math.abs(got[i]! - expected[i]!)).toBeLessThanOrEqual(3)
    }
  })
})

describe('HDR sources', () => {
  it('tone-maps iPhone-style HLG to BT.709 with SDR colours kept (±16)', async () => {
    const { result, outputPath } = await exportPart(fixture('hdr_hlg.mp4'), 30, 60)
    expect(result.ok, result.stderrTail).toBe(true)
    expect(streams(outputPath).find((s) => s.codec_type === 'video')!.color_space).toBe('bt709')
    // The HLG fixture was made from SMPTE HD bars; these are the true 75 % bar colours in BT.709
    // (measured straight from ffmpeg's smptehdbars through an explicit BT.709 conversion).
    const BARS: Record<number, [number, number, number]> = {
      300: [190, 190, 190],
      540: [190, 188, 0],
      780: [0, 189, 190],
      1020: [0, 189, 0],
      1260: [190, 0, 191],
    }
    for (const sx of [300, 540, 780, 1020, 1260]) {
      const expected = BARS[sx]!
      const got = pixel(
        outputPath,
        0,
        Math.round((sx * 1080) / 1920),
        VIDEO.y + Math.round((200 * 608) / 1080),
      )
      for (let i = 0; i < 3; i++)
        expect(Math.abs(got[i]! - expected[i]!), `bar at ${sx}: ${got} vs ${expected}`).toBeLessThanOrEqual(
          16,
        )
    }
  })
})

describe('export variants', () => {
  it('adds a silent stereo track for a source without audio', async () => {
    const { result, outputPath } = await exportPart(fixture('noaudio_1080p30.mp4'), 0, 30)
    expect(result.ok, result.stderrTail).toBe(true)
    const audio = streams(outputPath).find((s) => s.codec_type === 'audio')
    expect(audio).toBeDefined()
    expect(Number(audio!.duration)).toBeCloseTo(1, 1)
  })

  it('exports without audio when excluded', async () => {
    const { result, outputPath } = await exportPart(fixture('p720_25.mp4'), 0, 25, { includeAudio: false })
    expect(result.ok, result.stderrTail).toBe(true)
    expect(streams(outputPath).some((s) => s.codec_type === 'audio')).toBe(false)
  })

  it('handles an untagged 4:3 SD source', async () => {
    const { result, outputPath } = await exportPart(fixture('sd_4x3.mp4'), 0, 30, {
      videoRect: { x: 0, y: 555, width: 1080, height: 810 },
    })
    expect(result.ok, result.stderrTail).toBe(true)
    expect(streams(outputPath).find((s) => s.codec_type === 'video')!.nb_frames).toBe('30')
  })

  it('cancels cleanly and removes the partial file', async () => {
    const info = await probe(fixture('burned_1080p2997.mp4'))
    const outputPath = join(dir, 'cancelled.mp4')
    const job: RenderJobInput = {
      source: {
        path: fixture('burned_1080p2997.mp4'),
        fps: info.fps,
        height: info.height,
        colorSpace: info.colorSpace,
        hasAudio: true,
      },
      startFrame: 0,
      endFrame: info.frameCount,
      output: { width: 1080, height: 1920, fps: null },
      videoRect: VIDEO,
      framePngPath: framePng,
      outputPath,
      quality: 'high',
      includeAudio: true,
      audioFades: true,
    }
    const controller = new AbortController()
    const running = runFfmpeg(buildFfmpegArgs(job), {
      durationSec: jobDuration(job),
      outputPath,
      signal: controller.signal,
    })
    setTimeout(() => controller.abort(), 800)
    const result = await running
    expect(result.cancelled).toBe(true)
    expect(result.ok).toBe(false)
    expect(existsSync(outputPath)).toBe(false)
  })

  it('reports a clear error when ffmpeg is missing', async () => {
    const saved = process.env['REEL_FFMPEG']
    process.env['REEL_FFMPEG'] = '/nonexistent/ffmpeg'
    try {
      const result = await runFfmpeg(['-version'], { durationSec: 1, outputPath: join(dir, 'none.mp4') })
      expect(result.ok).toBe(false)
      expect(result.stderrTail).toContain('Could not start ffmpeg')
    } finally {
      if (saved === undefined) delete process.env['REEL_FFMPEG']
      else process.env['REEL_FFMPEG'] = saved
    }
  })
})

describe('hardware encoding', async () => {
  const { availableEncoders } = await import('../../electron/engine/capabilities')
  const hasNvenc = (await availableEncoders()).includes('h264_nvenc')

  it.skipIf(!hasNvenc)('NVENC export is frame-exact and colour-correct', async () => {
    const src = fixture('burned_1080p2997.mp4')
    const { result, outputPath } = await exportPart(src, 300, 600, {
      encoder: 'h264_nvenc',
      quality: 'balanced',
    })
    expect(result.ok, result.stderrTail).toBe(true)
    expect(streams(outputPath).find((s) => s.codec_type === 'video')!.nb_frames).toBe('300')
    expect(bestMatch(outputPath, 0, src, [299, 300, 301])).toBe(300)
    expect(bestMatch(outputPath, 299, src, [598, 599, 600])).toBe(599)
    const [r, g, b] = pixel(outputPath, 0, 300, 200)
    expect(
      [Math.abs(r - 255), g, Math.abs(b - 80)].every((d) => d <= 4),
      `${r},${g},${b}`,
    ).toBe(true)
  })

  it('always offers libx264', async () => {
    expect((await availableEncoders())[0]).toBe('libx264')
  })
})

describe('probe: containers without per-stream frame counts', () => {
  it('counts an MKV video by its own frames, not the longer audio', async () => {
    const info = await probe(fixture('mkv_long_audio.mkv'))
    expect(info.frameCount).toBe(150)
    expect(info.duration).toBeCloseTo(5, 1)
  })

  it('imports a streamed WebM that has no duration in its metadata', async () => {
    const info = await probe(fixture('streamed.webm'))
    expect(info.frameCount).toBe(120)
    expect(info.duration).toBeCloseTo(4, 1)
  })
})

describe('probe against real files', () => {
  it('matches ffprobe for every fixture', async () => {
    const expected: Record<string, [number, number, number]> = {
      'burned_1080p2997.mp4': [1920, 1080, 899],
      'p720_25.mp4': [1280, 720, 250],
      'rotated_phone.mp4': [1080, 1920, 120],
      // 120 stored, but the file's stated length (5.8 s) ends before its last frames are shown (5.95 s).
      'vfr_720p.mp4': [1280, 720, 123],
    }
    for (const [name, [w, h, frames]] of Object.entries(expected)) {
      const info = await probe(fixture(name))
      expect([info.width, info.height, info.frameCount]).toEqual([w, h, frames])
    }
  })
})

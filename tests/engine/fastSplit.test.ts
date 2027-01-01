import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ExportBatch, QueueState } from '@shared/export'
import {
  analyseKeyframes,
  buildCopyArgs,
  copyCut,
  keyframeNumbers,
  nearestKeyframe,
} from '../../electron/engine/fastSplit'
import { parsePackets } from '../../electron/engine/packets'
import { probe } from '../../electron/engine/probe'
import { ExportQueue } from '../../electron/engine/queue'
import { createProject } from '../../electron/engine/workspace'
import { ensureFixtures, fixture, frameRaw, mse, streams } from './helpers'

const SRC = fixture('burned_1080p2997.mp4')
let home: string
let projectDir: string
let out: string

beforeAll(async () => {
  ensureFixtures()
  home = mkdtempSync(join(tmpdir(), 'reel-fast-home-'))
  process.env['REEL_HOME'] = home
  process.env['REEL_WORKSPACE'] = join(home, 'workspace')
  projectDir = (await createProject('Fast')).dir
})
afterAll(() => {
  rmSync(home, { recursive: true, force: true })
})

function whenDone(queue: ExportQueue): Promise<QueueState> {
  return new Promise((resolve) => {
    const off = queue.onChange((state, done) => {
      if (done) {
        off()
        resolve(state)
      }
    })
  })
}

function batch(parts: [number, number][], patch: Partial<ExportBatch> = {}): ExportBatch {
  return {
    sourcePath: SRC,
    projectDir,
    projectName: 'Fast',
    output: { width: 1920, height: 1080, fps: null },
    videoRect: { x: 0, y: 0, width: 1920, height: 1080 },
    quality: 'balanced',
    encoder: 'libx264',
    mode: 'copy',
    includeAudio: true,
    audioFades: false,
    jobs: parts.map(([startFrame, endFrame], i) => ({
      id: `j${i}`,
      partIndex: i,
      label: `Part ${i + 1}`,
      startFrame,
      endFrame,
      fileName: `fast_${i + 1}.mp4`,
      pngIndex: 0,
    })),
    pngs: [],
    snapshot: {},
    ...patch,
  }
}

function match(file: string, outIndex: number, candidates: number[]): number {
  const a = frameRaw(file, outIndex, { scale: [192, 108], gray: true })
  return candidates
    .map((c) => ({ c, err: mse(a, frameRaw(SRC, c, { scale: [192, 108], gray: true })) }))
    .sort((x, y) => x.err - y.err)[0]!.c
}

describe('keyframes', () => {
  it('parses packet flags into frame numbers relative to the first frame', () => {
    const csv =
      '0.033367,0.03,90,K__\n0.066733,0.03,9,___\n8.375033,0.03,90,K__\nN/A,0.03,9,___\n16.716700,0.03,90,K_\n'
    expect(keyframeNumbers(parsePackets(csv), { num: 30000, den: 1001 })).toEqual([0, 250, 500])
  })

  it('finds the nearest keyframe', () => {
    expect(nearestKeyframe(260, [0, 250, 500])).toBe(250)
    expect(nearestKeyframe(375, [0, 250, 500])).toBe(250) // a tie goes to the earlier keyframe
    expect(nearestKeyframe(376, [0, 250, 500])).toBe(500)
    expect(nearestKeyframe(380, [0, 250, 500])).toBe(500)
  })

  it('lists H.264 keyframes and verifies stream copy keeps every frame', async () => {
    const kf = await analyseKeyframes(SRC, await probe(SRC))
    expect(kf).toMatchObject({
      keyframes: [0, 250, 500, 750],
      copyable: true,
      reason: null,
      videoStartOffset: 0,
      audioCopyable: true,
      total: 899,
    })
  })

  it('refuses open-GOP HEVC, which would drop frames at the cuts', async () => {
    const path = fixture('hevc_open_gop.mp4')
    const kf = await analyseKeyframes(path, await probe(path))
    expect(kf.copyable).toBe(false)
    expect(kf.reason).toMatch(/exact frames/)
    expect(kf.keyframes.slice(0, 3)).toEqual([0, 60, 120])
  })

  it('an MKV whose audio starts first: parts still start on their own keyframe', async () => {
    // AAC in Matroska starts ~23 ms before the video: keyframes count from the video's first frame, the
    // copy seek from the file's start (it used to land a keyframe early: part 2 was part 1 again).
    const dir = mkdtempSync(join(tmpdir(), 'reel-mkv-'))
    const src = join(dir, 'audio-first.mkv')
    execFileSync('ffmpeg', [
      ...['-hide_banner', '-loglevel', 'error', '-y'],
      ...['-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30:d=4', '-f', 'lavfi', '-i', 'sine=d=4'],
      ...['-c:v', 'libx264', '-g', '30', '-keyint_min', '30', '-sc_threshold', '0', '-bf', '0'],
      ...['-c:a', 'aac', src],
    ])
    try {
      const info = await probe(src)
      const kf = await analyseKeyframes(src, info)
      expect(kf.copyable).toBe(true)
      expect(kf.videoStartOffset).toBeGreaterThan(0.01)
      const out = join(dir, 'part2.mp4')
      execFileSync('ffmpeg', [
        ...buildCopyArgs({
          sourcePath: src,
          fps: info.fps,
          cut: copyCut(kf, 30, 60, info.frameCount)!,
          includeAudio: true,
          outputPath: out,
          videoStartOffset: kf.videoStartOffset,
          seekShift: kf.seekShift,
        }).filter((a) => a !== '-progress' && a !== 'pipe:1'),
      ])
      const first = frameRaw(out, 0, { scale: [80, 60], gray: true })
      expect(mse(first, frameRaw(src, 30, { scale: [80, 60], gray: true }))).toBeLessThan(2)
      expect(mse(first, frameRaw(src, 0, { scale: [80, 60], gray: true }))).toBeGreaterThan(2)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('caches the analysis', async () => {
    const started = Date.now()
    await analyseKeyframes(SRC, await probe(SRC))
    expect(Date.now() - started).toBeLessThan(300)
  })
})

describe('fast split (stream copy)', () => {
  it('builds copy args that seek half a frame past the keyframe', () => {
    const args = buildCopyArgs({
      sourcePath: '/v.mp4',
      fps: { num: 30000, den: 1001 },
      cut: { start: (250 * 1001) / 30000, length: (250 * 1001) / 30000, frames: 250 },
      includeAudio: true,
      outputPath: '/o.mp4',
    })
    expect(args.join(' ')).toContain(
      '-ss 8.358350 -i /v.mp4'.replace('8.358350', String(Number(((250.5 * 1001) / 30000).toFixed(6)))),
    )
    expect(args.join(' ')).toContain('-c copy -frames:v 250')
    expect(args).not.toContain('-filter_complex')
  })

  it('splits at keyframes without re-encoding: frame-exact, original quality, fast', async () => {
    const queue = new ExportQueue()
    const done = whenDone(queue)
    const started = Date.now()
    await queue.submit(
      batch([
        [0, 250],
        [250, 500],
        [500, 899],
      ]),
    )
    const state = await done
    const seconds = (Date.now() - started) / 1000
    out = state.runDir!
    expect(state.jobs.map((j) => j.status)).toEqual(['done', 'done', 'done'])
    const expected: [number, number, number][] = [
      [0, 250, 1],
      [250, 500, 2],
      [500, 899, 3],
    ]
    for (const [start, end, n] of expected) {
      const file = join(out, `fast_${n}.mp4`)
      const v = streams(file).find((s) => s.codec_type === 'video')!
      expect([v.width, v.height, v.nb_frames], `part ${n}`).toEqual([1920, 1080, String(end - start)])
      expect(
        match(
          file,
          0,
          [start - 1, start, start + 1].filter((c) => c >= 0),
        ),
      ).toBe(start)
      expect(
        match(
          file,
          end - start - 1,
          [end - 2, end - 1, end].filter((c) => c < 899),
        ),
      ).toBe(end - 1)
      expect(streams(file).some((s) => s.codec_type === 'audio')).toBe(true)
    }
    // Stream copy: the video bitstream is the source's own (same codec, no generation loss).
    expect(streams(join(out, 'fast_2.mp4')).find((s) => s.codec_type === 'video')).toMatchObject({
      codec_name: 'h264',
    })
    expect(seconds).toBeLessThan(5)
    // Sizes add up to about the source (nothing re-encoded).
    const total = [1, 2, 3].reduce((t, n) => t + readFileSync(join(out, `fast_${n}.mp4`)).byteLength, 0)
    expect(total / readFileSync(SRC).byteLength).toBeGreaterThan(0.95)
  })

  it('rejects cuts that are not on keyframes', async () => {
    await expect(new ExportQueue().submit(batch([[0, 300]]))).rejects.toThrow(/Not on a keyframe: Part 1/)
  })

  it('rejects a file that cannot be copied exactly', async () => {
    const path = fixture('hevc_open_gop.mp4')
    await expect(new ExportQueue().submit(batch([[0, 60]], { sourcePath: path }))).rejects.toThrow(
      /exact frames/,
    )
  })
})

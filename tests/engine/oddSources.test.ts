import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ExportBatch, QueueState } from '@shared/export'
import { analyseAudio } from '../../electron/engine/audioAnalysis'
import { analyseKeyframes } from '../../electron/engine/fastSplit'
import { probe } from '../../electron/engine/probe'
import { ExportQueue } from '../../electron/engine/queue'
import { thumbnail } from '../../electron/engine/thumbnails'
import { createProject, readManifest, writeManifest } from '../../electron/engine/workspace'

/**
 * Videos that don't start, end or tick like a plain MP4: every frame carries its own number (16 black or
 * white blocks), so an exported part can be read back frame by frame.
 */
let home: string
let projectDir: string
let png: Uint8Array
const at = (name: string) => join(home, name)
const ff = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args])

const NUMBERED = "geq=lum='if(lt(Y,16),if(mod(floor(N/pow(2,15-floor(X/16))),2),235,16),128)':cb=128:cr=128"

function numbered(
  name: string,
  opts: { fps?: string; sec?: number; audio?: string[]; vf?: string; out?: string[] } = {},
): string {
  const { fps = '30', sec = 12, audio = ['-f', 'lavfi', '-i', `sine=d=${sec}`], vf = '', out = [] } = opts
  const x264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '2', '-sc_threshold', '0']
  ff(
    ...['-f', 'lavfi', '-i', `color=s=256x192:r=${fps}:d=${sec}`, ...audio],
    ...['-vf', NUMBERED + vf, ...x264, ...out, at(name)],
  )
  return at(name)
}

/** The number on every frame of a file, in order. */
function numbers(file: string): number[] {
  const raw = execFileSync(
    'ffmpeg',
    [
      ...['-v', 'error', '-i', file, '-map', '0:v', '-vsync', 'passthrough'],
      ...['-vf', 'crop=256:16:0:0,scale=16:1:flags=area', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'],
    ],
    { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] },
  )
  const out: number[] = []
  for (let i = 0; i + 16 <= raw.length; i += 16)
    out.push(raw.subarray(i, i + 16).reduce((v, lum) => v * 2 + (lum > 128 ? 1 : 0), 0))
  return out
}

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

/** [start, duration] of a file's video and audio streams. */
function spans(file: string): { video: [number, number]; audio: [number, number] | null } {
  const json = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file]).toString(),
  ) as { streams: { codec_type: string; start_time: string; duration: string }[] }
  const span = (type: string): [number, number] | null => {
    const s = json.streams.find((x) => x.codec_type === type)
    return s ? [Number(s.start_time), Number(s.duration)] : null
  }
  return { video: span('video')!, audio: span('audio') }
}

function whenDone(queue: ExportQueue): Promise<QueueState> {
  return new Promise((resolve) => queue.onChange((state, done) => done && resolve(state)))
}

async function exportParts(
  sourcePath: string,
  parts: [number, number][],
  patch: Partial<ExportBatch> = {},
): Promise<QueueState> {
  const queue = new ExportQueue()
  const done = whenDone(queue)
  await queue.submit({
    sourcePath,
    projectDir,
    projectName: 'Odd',
    output: { width: 256, height: 192, fps: null },
    videoRect: { x: 0, y: 0, width: 256, height: 192 },
    quality: 'fast',
    encoder: 'libx264',
    mode: 'reencode',
    includeAudio: true,
    audioFades: true,
    jobs: parts.map(([startFrame, endFrame], i) => ({
      id: `j${i}`,
      partIndex: i,
      label: `Part ${i + 1}`,
      startFrame,
      endFrame,
      fileName: `p${i}.mp4`,
      pngIndex: 0,
    })),
    pngs: [png],
    snapshot: {},
    ...patch,
  })
  return done
}

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'reel-odd-'))
  process.env['REEL_HOME'] = at('home')
  process.env['REEL_WORKSPACE'] = at('workspace')
  projectDir = (await createProject('Odd')).dir
  ff('-f', 'lavfi', '-i', 'color=red@0:s=256x192,format=rgba', '-frames:v', '1', at('frame.png'))
  png = new Uint8Array(readFileSync(at('frame.png')))
})
afterAll(() => rmSync(home, { recursive: true, force: true }))

describe('re-encode', () => {
  it('a 60 fps MKV: no frame twice at a cut, none missing at the end', async () => {
    // The sound often starts about 25 ms before the video there: more than a frame at 60 fps.
    const plain = numbered('sixty.mp4', { fps: '60', sec: 5 })
    const src = at('sixty.mkv')
    ff('-itsoffset', '0.025', '-i', plain, '-i', plain, '-map', '0:v', '-map', '1:a', '-c', 'copy', src)
    const info = await probe(src)
    expect(info.videoStart).toBeGreaterThan(0.017)
    const state = await exportParts(src, [
      [0, 100],
      [100, info.frameCount],
    ])
    expect(numbers(state.jobs[0]!.outputPath)).toEqual(range(0, 100))
    expect(numbers(state.jobs[1]!.outputPath)).toEqual(range(100, 300))
  })

  it('a video that starts 2 s after its sound: part 1 has a picture from its start', async () => {
    const plain = numbered('plain.mkv', { sec: 6 })
    ff(
      '-itsoffset',
      '2',
      '-i',
      plain,
      '-i',
      plain,
      '-map',
      '0:v',
      '-map',
      '1:a',
      '-c',
      'copy',
      at('late.mkv'),
    )
    const info = await probe(at('late.mkv'))
    expect(info).toMatchObject({ frameCount: 180, isVfr: false })
    const state = await exportParts(at('late.mkv'), [
      [0, 90],
      [90, 180],
    ])
    const files = state.jobs.map((j) => j.outputPath)
    expect(files.map((f) => spans(f).video)).toEqual([
      [0, 3],
      [0, 3],
    ])
    expect(files.flatMap(numbers)).toEqual(range(0, 180))

    // The waveform and the thumbnails count from the same first frame.
    const levels = (await analyseAudio(at('late.mkv'), info))!.levels
    expect(levels.length / 50).toBeCloseTo(4, 0)
    await expect(thumbnail(at('late.mkv'), 5.9, 64)).resolves.toMatch(/^data:image\/jpeg/)
  })

  it('a recording that holds a frame for seconds: full length, and parts stay inside their cuts', async () => {
    // 3 s of motion at 30 fps, then one frame every 4 s.
    const vf = ",select='lt(n,90)+not(mod(n,120))'"
    for (const name of ['hold.mkv', 'hold.mp4']) {
      const src = numbered(name, { sec: 21, vf, out: ['-vsync', 'vfr'] })
      const info = await probe(src)
      expect(info.isVfr, name).toBe(true)
      const fps = info.fps.num / info.fps.den
      // Frames start at 0, 4, … 20 s: the timeline must reach past the last one.
      expect(info.frameCount / fps, name).toBeGreaterThan(19.9)
      // Cut at 6 s and 10 s, both while a frame is held.
      const [a, b] = [Math.round(6 * fps), Math.round(10 * fps)]
      const state = await exportParts(src, [[a, b]])
      const file = state.jobs[0]!.outputPath
      const { video, audio } = spans(file)
      const seconds = (b - a) / fps
      expect(video[0], name).toBe(0)
      expect(video[1], name).toBeCloseTo(seconds, 1)
      expect(audio![1], name).toBeCloseTo(seconds, 1)
      // The frame from 4 s is still on screen at 6 s, the one from 8 s comes next, and nothing from 12 s.
      expect([...new Set(numbers(file))], name).toEqual([120, 240])
    }
  })

  it('sound that ends before the video goes on as silence', async () => {
    const src = numbered('short-sound.mp4', { sec: 8, audio: ['-f', 'lavfi', '-i', 'sine=d=3'] })
    const state = await exportParts(src, [
      [0, 120],
      [120, 240],
    ])
    expect(state.jobs.map((j) => j.status)).toEqual(['done', 'done'])
    for (const j of state.jobs) {
      expect(spans(j.outputPath).audio![1]).toBeCloseTo(4, 1)
      expect(numbers(j.outputPath)).toHaveLength(120)
    }
  })
})

describe('a video trimmed without re-encoding', () => {
  let src: string
  beforeAll(() => {
    numbered('long.mp4', { sec: 20, out: ['-g', '600', '-keyint_min', '600'] })
    src = at('trimmed.mp4')
    ff('-ss', '8', '-i', at('long.mp4'), '-c', 'copy', src)
  })

  it('is as long as what is shown, not its hidden frames', async () => {
    const info = await probe(src)
    expect(info).toMatchObject({ frameCount: 360, videoStart: 0 })
    expect(info.duration).toBeCloseTo(12, 1)
    const state = await exportParts(src, [[180, 360]])
    expect(numbers(state.jobs[0]!.outputPath)).toEqual(range(420, 600))
  })

  it('says why it cannot be split fast', async () => {
    const kf = await analyseKeyframes(src, await probe(src))
    expect(kf.copyable).toBe(false)
  })

  it('an old run with parts past the real end: exports what exists, never an empty part', async () => {
    // A run from before 1.0.1 recorded parts of the 600 frames it believed in.
    const queue = new ExportQueue()
    const first = await exportParts(src, [
      [0, 180],
      [180, 360],
    ])
    const runDir = first.runDir!
    const manifest = await readManifest(runDir)
    delete manifest.source
    manifest.status = 'failed'
    writeFileSync(join(runDir, '.reel', 'frame_000.png'), png)
    manifest.jobs = [
      { ...manifest.jobs[0]!, id: 'a', startFrame: 300, endFrame: 480, durationSec: 6, status: 'error' },
      { ...manifest.jobs[1]!, id: 'b', startFrame: 480, endFrame: 600, durationSec: 4, status: 'error' },
    ]
    await writeManifest(runDir, manifest)
    const done = whenDone(queue)
    await queue.retry(runDir)
    const state = await done
    // What exists is exported; the part with nothing in it stays an error.
    expect(state.jobs.map((j) => j.status)).toEqual(['done'])
    expect(numbers(state.jobs[0]!.outputPath)).toEqual(range(540, 600))
    const after = await readManifest(runDir)
    expect(after.status).toBe('failed')
    expect(after.jobs[1]).toMatchObject({ status: 'error', error: expect.stringMatching(/past the end/) })
    await expect(queue.retry(runDir)).rejects.toThrow(/past the end/)
  })
})

describe('a part is only done when it holds its frames', () => {
  it('fails when ffmpeg says it worked but wrote too little', async () => {
    const src = numbered('whole.mp4', { sec: 4 })
    const short = numbered('short.mp4', { sec: 1 })
    // An ffmpeg that always "succeeds" with a 30-frame file.
    writeFileSync(at('fake-ffmpeg'), `#!/bin/sh\nfor out; do :; done\ncp '${short}' "$out"\n`, {
      mode: 0o755,
    })
    const saved = process.env['REEL_FFMPEG']
    process.env['REEL_FFMPEG'] = at('fake-ffmpeg')
    try {
      const state = await exportParts(src, [
        [0, 60],
        [60, 90],
      ])
      expect(state.jobs.map((j) => [j.status, j.attempt])).toEqual([
        ['error', 1],
        ['done', 1],
      ])
      expect(state.jobs[0]!.error).toMatch(/Only 30 of 60 frames/)
      expect(existsSync(state.jobs[0]!.outputPath)).toBe(false)
    } finally {
      if (saved === undefined) delete process.env['REEL_FFMPEG']
      else process.env['REEL_FFMPEG'] = saved
    }
  })

  it('accepts every change of frame rate', async () => {
    const src = numbered('film.mp4', { fps: '24000/1001', sec: 5 })
    const { frameCount } = await probe(src)
    for (const num of [30, 60]) {
      const state = await exportParts(
        src,
        [
          [0, 50],
          [50, 51],
          [51, frameCount],
        ],
        { output: { width: 256, height: 192, fps: { num, den: 1 } } },
      )
      expect(state.jobs.map((j) => j.error)).toEqual([undefined, undefined, undefined])
    }
  })
})

describe('retrying a run from before 1.0.1', () => {
  it('counts frames as that run did: at its frame rate, from the start of the file', async () => {
    const src = numbered('old-run.mkv', { fps: '60', sec: 4 })
    const first = await exportParts(src, [[100, 160]])
    const runDir = first.runDir!
    expect((await readManifest(runDir)).source).toMatchObject({ fps: { num: 60, den: 1 } })

    const manifest = await readManifest(runDir)
    delete manifest.source
    manifest.status = 'failed'
    // Read as 30 fps then: frames 50–80 are the seconds 1.67–2.67.
    Object.assign(manifest.jobs[0]!, { startFrame: 50, endFrame: 80, durationSec: 1, status: 'error' })
    writeFileSync(join(runDir, '.reel', 'frame_000.png'), png)
    await writeManifest(runDir, manifest)
    const queue = new ExportQueue()
    const done = whenDone(queue)
    await queue.retry(runDir)
    const state = await done
    expect(state.jobs[0]!.status).toBe('done')
    const got = numbers(state.jobs[0]!.outputPath)
    expect(got).toHaveLength(30)
    expect(Math.abs(got[0]! - 99)).toBeLessThanOrEqual(1)
  })
})

describe('fast split', () => {
  const copy = { mode: 'copy' as const, pngs: [] }

  it('an MKV with B-frames: every part is its own frames, also with only two keyframes', async () => {
    for (const [name, sec] of [
      ['two-keys.mkv', 12],
      ['many-keys.mkv', 30],
    ] as const) {
      const src = numbered(name, { sec, out: ['-g', '250', '-keyint_min', '250'] })
      const info = await probe(src)
      const kf = await analyseKeyframes(src, info)
      expect(kf.copyable, kf.reason ?? '').toBe(true)
      const cuts = [...kf.keyframes, info.frameCount]
      const state = await exportParts(
        src,
        kf.keyframes.map((k, i) => [k, cuts[i + 1]!]),
        copy,
      )
      expect(state.jobs.every((j) => j.status === 'done')).toBe(true)
      expect(state.jobs.flatMap((j) => numbers(j.outputPath))).toEqual(range(0, sec * 30))
      for (const j of state.jobs) expect(spans(j.outputPath).audio![1]).toBeCloseTo(j.durationSec, 0)
    }
  })

  it('a recording that dropped a few frames loses none at the cuts', async () => {
    const src = numbered('dropped.mp4', {
      sec: 120,
      vf: ",select='not(between(n,1000,1002))'",
      out: ['-vsync', 'vfr', '-g', '60', '-keyint_min', '60'],
    })
    const info = await probe(src)
    expect(info.isVfr).toBe(false)
    const kf = (await analyseKeyframes(src, info)).keyframes
    const cuts = [0, kf[10]!, kf[25]!, kf[40]!, kf[55]!, info.frameCount]
    const state = await exportParts(
      src,
      cuts.slice(1).map((end, i) => [cuts[i]!, end]),
      copy,
    )
    expect(state.jobs.map((j) => j.error)).toEqual(cuts.slice(1).map(() => undefined))
    expect(state.jobs.flatMap((j) => numbers(j.outputPath))).toEqual(
      range(0, 3600).filter((n) => n < 1000 || n > 1002),
    )
  })

  it('sound an MP4 cannot hold: says so, and works without the sound', async () => {
    const src = numbered('camera.mov', { sec: 4, out: ['-g', '30', '-c:a', 'pcm_u8'] })
    const info = await probe(src)
    expect(await analyseKeyframes(src, info)).toMatchObject({ copyable: true, audioCopyable: false })
    await expect(exportParts(src, [[0, 60]], copy)).rejects.toThrow(/Include audio/)
    const state = await exportParts(src, [[60, 120]], { ...copy, includeAudio: false })
    expect(numbers(state.jobs[0]!.outputPath)).toEqual(range(60, 120))
  })
})

describe('very long videos', () => {
  it('a 3-hour MP4 and MKV can be read and split fast', async () => {
    // Three hours at 30 fps from a 10-minute clip, looped without re-encoding.
    ff(
      ...['-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=30:d=600', '-c:v', 'libx264', '-preset', 'ultrafast'],
      ...['-g', '300', at('ten.mp4')],
    )
    for (const name of ['three-hours.mp4', 'three-hours.mkv']) {
      ff('-stream_loop', '17', '-i', at('ten.mp4'), '-c', 'copy', at(name))
      const info = await probe(at(name))
      expect(info.frameCount, name).toBe(324_000)
      const kf = await analyseKeyframes(at(name), info)
      expect(kf.copyable, `${name} ${kf.reason}`).toBe(true)
      const state = await exportParts(at(name), [[323_700, 324_000]], copy3h)
      expect(state.jobs[0]!.status, basename(name)).toBe('done')
    }
  })
  const copy3h = { mode: 'copy' as const, pngs: [], includeAudio: false }
})

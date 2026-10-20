import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ExportBatch, QueueState } from '@shared/export'
import type { HistoryEvent } from '@shared/workspace'
import { ExportQueue, RETRY_DELAYS_MS } from '../../electron/engine/queue'
import { createProject, readManifest } from '../../electron/engine/workspace'
import { ensureFixtures, fixture, makeFramePng, streams } from './helpers'

let home: string
let projectDir: string
let png: Uint8Array

beforeAll(async () => {
  ensureFixtures()
  home = mkdtempSync(join(tmpdir(), 'reel-queue-home-'))
  process.env['REEL_HOME'] = home
  process.env['REEL_WORKSPACE'] = join(home, 'workspace')
  projectDir = (await createProject('Queue test')).dir
  const pngPath = join(home, 'frame.png')
  makeFramePng(pngPath, { y: 656, height: 608 })
  png = new Uint8Array(readFileSync(pngPath))
  // Automatic retries without the real waits.
  RETRY_DELAYS_MS.splice(0, RETRY_DELAYS_MS.length, 20, 20)
})
afterAll(() => {
  rmSync(home, { recursive: true, force: true })
})

function batch(jobs: [number, number, string][], patch: Partial<ExportBatch> = {}): ExportBatch {
  return {
    sourcePath: fixture('burned_1080p2997.mp4'),
    projectDir,
    projectName: 'Queue test',
    output: { width: 1080, height: 1920, fps: null },
    videoRect: { x: 0, y: 656, width: 1080, height: 608 },
    quality: 'fast',
    encoder: 'libx264',
    mode: 'reencode',
    includeAudio: true,
    audioFades: true,
    jobs: jobs.map(([startFrame, endFrame, fileName], i) => ({
      id: `j${i}`,
      partIndex: i,
      label: `Part ${i + 1}`,
      startFrame,
      endFrame,
      fileName,
      pngIndex: 0,
    })),
    pngs: [png],
    snapshot: { name: 'Queue test' },
    ...patch,
  }
}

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

const history = (): HistoryEvent[] =>
  JSON.parse(readFileSync(join(projectDir, 'history.json'), 'utf8')) as HistoryEvent[]
const frames = (runDir: string) => readdirSync(join(runDir, '.reel')).filter((n) => n.endsWith('.png'))

describe('ExportQueue', () => {
  it('runs jobs in order into a dated run folder and records the run', async () => {
    const queue = new ExportQueue()
    const statuses: string[] = []
    queue.onChange((s) => statuses.push(s.jobs.map((j) => j.status[0]).join('')))
    const done = whenDone(queue)
    await queue.submit(
      batch([
        [0, 60, 'a.mp4'],
        [60, 120, 'b.mp4'],
      ]),
    )
    const final = await done
    expect(final.jobs.map((j) => j.status)).toEqual(['done', 'done'])
    expect(final.running).toBe(false)
    expect(statuses).toContain('rw') // first rendering while the second waits
    expect(statuses).toContain('dr')

    const runDir = final.runDir!
    expect(dirname(runDir)).toBe(join(projectDir, 'exports'))
    expect(basename(runDir)).toMatch(/^\d{4}-\d\d-\d\d \d\d-\d\d-\d\d/)
    for (const name of ['a.mp4', 'b.mp4']) {
      const v = streams(join(runDir, name)).find((s) => s.codec_type === 'video')!
      expect(v.nb_frames).toBe('60')
    }
    const manifest = await readManifest(runDir)
    expect(manifest.status).toBe('done')
    expect(manifest.jobs.map((j) => [j.startFrame, j.endFrame, j.fileName, j.status, j.attempts])).toEqual([
      [0, 60, 'a.mp4', 'done', 1],
      [60, 120, 'b.mp4', 'done', 1],
    ])
    expect(frames(runDir)).toEqual([]) // a finished run no longer needs its design frames
    expect(JSON.parse(readFileSync(join(runDir, '.reel', 'project.json'), 'utf8'))).toEqual({
      name: 'Queue test',
    })
    expect(history().map((e) => e.type)).toEqual(['created', 'export-started', 'export-finished'])
  })

  it('gives every export its own folder, so nothing is ever overwritten', async () => {
    const queue = new ExportQueue()
    let done = whenDone(queue)
    await queue.submit(batch([[0, 30, 'same.mp4']]))
    const first = (await done).runDir!
    done = whenDone(queue)
    await queue.submit(batch([[0, 30, 'same.mp4']]))
    const second = (await done).runDir!
    expect(second).not.toBe(first)
    expect(existsSync(join(first, 'same.mp4'))).toBe(true)
    expect(existsSync(join(second, 'same.mp4'))).toBe(true)
  })

  it('cancels without partial files, then resumes the same parts into the same folder', async () => {
    const queue = new ExportQueue()
    let done = whenDone(queue)
    await queue.submit(
      batch(
        [
          [0, 899, 'long1.mp4'],
          [0, 60, 'short.mp4'],
        ],
        { quality: 'high' },
      ),
    )
    await new Promise((r) => setTimeout(r, 700))
    queue.cancel(queue.getState().batchId!)
    const cancelled = await done
    const runDir = cancelled.runDir!
    expect(cancelled.jobs.map((j) => j.status)).toEqual(['cancelled', 'cancelled'])
    expect(readdirSync(runDir).filter((n) => n.endsWith('.mp4'))).toEqual([])
    expect((await readManifest(runDir)).status).toBe('cancelled')
    expect(frames(runDir)).toHaveLength(1) // kept for the retry

    done = whenDone(queue)
    await queue.retry(runDir)
    const resumed = await done
    expect(resumed.runDir).toBe(runDir)
    expect(resumed.jobs.map((j) => j.status)).toEqual(['done', 'done'])
    expect(streams(join(runDir, 'long1.mp4')).find((s) => s.codec_type === 'video')!.nb_frames).toBe('899')
    expect((await readManifest(runDir)).status).toBe('done')
    await expect(queue.retry(runDir)).rejects.toThrow(/already done/)
  }, 120_000)

  it('retries a failing part automatically, records it, and can retry it again later', async () => {
    const queue = new ExportQueue()
    let done = whenDone(queue)
    const attempts: number[] = []
    const off = queue.onChange((s) => {
      const a = s.jobs[0]?.attempt ?? 0
      if (attempts.at(-1) !== a) attempts.push(a)
    })
    // A broken design frame makes ffmpeg fail every time.
    await queue.submit(batch([[0, 30, 'broken.mp4']], { pngs: [new Uint8Array([1, 2, 3, 4])] }))
    const failed = await done
    off()
    const runDir = failed.runDir!
    expect(failed.jobs[0]!.status).toBe('error')
    expect(attempts).toEqual([0, 1, 2, 3])
    const manifest = await readManifest(runDir)
    expect(manifest.status).toBe('failed')
    expect(manifest.jobs[0]).toMatchObject({ status: 'error', attempts: 3 })
    expect(existsSync(join(runDir, 'broken.mp4'))).toBe(false)

    // Whatever caused it is fixed (here: the frame); "Retry" re-runs the same part, frames and name.
    writeFileSync(join(runDir, '.reel', manifest.jobs[0]!.frameFile!), png)
    done = whenDone(queue)
    await queue.retry(runDir)
    expect((await done).jobs[0]!.status).toBe('done')
    expect((await readManifest(runDir)).jobs[0]).toMatchObject({ status: 'done', attempts: 4 })
    expect(
      history()
        .filter((e) => e.run === runDir)
        .map((e) => e.type),
    ).toEqual(['export-started', 'export-finished', 'export-retried', 'export-finished'])
  }, 60_000)

  it('allows only one batch at a time', async () => {
    const queue = new ExportQueue()
    const done = whenDone(queue)
    await queue.submit(batch([[0, 90, 'one.mp4']]))
    await expect(queue.submit(batch([[0, 30, 'two.mp4']]))).rejects.toThrow(/already running/)
    await expect(queue.retry('/nowhere')).rejects.toThrow(/already running/)
    await done
  })

  it('rejects a missing project folder', async () => {
    await expect(
      new ExportQueue().submit(batch([[0, 30, 'x.mp4']], { projectDir: join(projectDir, 'nope') })),
    ).rejects.toThrow(/not found/)
  })
})

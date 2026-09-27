import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ExportBatch, QueueState } from '@shared/export'
import { ExportQueue } from '../../electron/engine/queue'
import { ensureFixtures, fixture, makeFramePng, streams } from './helpers'

let home: string
let out: string
let png: Uint8Array

beforeAll(() => {
  ensureFixtures()
  home = mkdtempSync(join(tmpdir(), 'reel-queue-home-'))
  out = mkdtempSync(join(tmpdir(), 'reel-queue-out-'))
  process.env['REEL_HOME'] = home
  const pngPath = join(home, 'frame.png')
  makeFramePng(pngPath, { y: 656, height: 608 })
  png = new Uint8Array(readFileSync(pngPath))
})
afterAll(() => {
  rmSync(home, { recursive: true, force: true })
  rmSync(out, { recursive: true, force: true })
})

function batch(jobs: [number, number, string][], patch: Partial<ExportBatch> = {}): ExportBatch {
  return {
    sourcePath: fixture('burned_1080p2997.mp4'),
    outputDir: out,
    output: { width: 1080, height: 1920, fps: null },
    videoRect: { x: 0, y: 656, width: 1080, height: 608 },
    quality: 'fast',
    encoder: 'libx264',
    mode: 'reencode',
    includeAudio: true,
    audioFades: true,
    overwrite: false,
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
    snapshot: {},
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

describe('ExportQueue', () => {
  it('runs jobs in order, reports progress, and cleans its temp folder', async () => {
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
    for (const name of ['a.mp4', 'b.mp4']) {
      const v = streams(join(out, name)).find((s) => s.codec_type === 'video')!
      expect(v.nb_frames).toBe('60')
    }
    expect(readdirSync(join(home, 'tmp'))).toEqual([])
  })

  it('refuses to overwrite unless asked', async () => {
    const queue = new ExportQueue()
    await expect(queue.submit(batch([[0, 30, 'a.mp4']]))).rejects.toThrow(/already exist/)
    const done = whenDone(queue)
    await queue.submit(batch([[0, 30, 'a.mp4']], { overwrite: true }))
    expect((await done).jobs[0]!.status).toBe('done')
    expect(streams(join(out, 'a.mp4')).find((s) => s.codec_type === 'video')!.nb_frames).toBe('30')
  })

  it('cancels the whole batch and leaves no partial files', async () => {
    const queue = new ExportQueue()
    const done = whenDone(queue)
    await queue.submit(
      batch(
        [
          [0, 899, 'long1.mp4'],
          [0, 899, 'long2.mp4'],
        ],
        { quality: 'high' },
      ),
    )
    await new Promise((r) => setTimeout(r, 700))
    queue.cancel(queue.getState().batchId!)
    const final = await done
    expect(final.jobs.map((j) => j.status)).toEqual(['cancelled', 'cancelled'])
    expect(existsSync(join(out, 'long1.mp4'))).toBe(false)
    expect(existsSync(join(out, 'long2.mp4'))).toBe(false)
  })

  it('allows only one batch at a time', async () => {
    const queue = new ExportQueue()
    const done = whenDone(queue)
    await queue.submit(batch([[0, 90, 'one.mp4']], { overwrite: true }))
    await expect(queue.submit(batch([[0, 30, 'two.mp4']]))).rejects.toThrow(/already running/)
    await done
  })

  it('rejects a missing output folder', async () => {
    await expect(
      new ExportQueue().submit(batch([[0, 30, 'x.mp4']], { outputDir: join(out, 'nope') })),
    ).rejects.toThrow(/not found/)
  })
})

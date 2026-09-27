import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { QueueState } from '@shared/export'
import { fixture, frameRaw, mse, streams } from '../engine/helpers'
import { importVideo, launchApp, stubOpenDialog, type AppHandle } from './app'

// PLAN §1 definition of done, at full scale. Opt-in: REEL_DOD=1 npx vitest run --project e2e tests/e2e/definitionOfDone.test.ts
const LONG = fixture('long_15min_1080p2997.mp4')
let h: AppHandle
let page: Page
let out: string

beforeAll(() => {
  if (!process.env['REEL_DOD']) return
  if (!existsSync(LONG)) {
    execFileSync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=1920x1080:r=30000/1001:d=900',
      '-f',
      'lavfi',
      '-i',
      'sine=f=1000:r=48000:d=900',
      '-vf',
      "drawtext=text='%{frame_num}':fontsize=220:fontcolor=white:box=1:boxcolor=black:boxborderw=20:x=60:y=60",
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-pix_fmt',
      'yuv420p',
      '-colorspace',
      'bt709',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-color_range',
      'tv',
      '-c:a',
      'aac',
      '-shortest',
      LONG,
    ])
  }
  out = mkdtempSync(join(tmpdir(), 'reel-dod-'))
}, 15 * 60_000) // generating the 15-minute source takes a few minutes
afterAll(async () => {
  await h?.close()
  if (out) rmSync(out, { recursive: true, force: true })
})

const project = () =>
  page.evaluate(() =>
    (window as unknown as { __reel: { project: () => { splits: number[] } } }).__reel.project(),
  )
const queue = () =>
  page.evaluate(() => (window as unknown as { __reel: { queue: () => QueueState } }).__reel.queue())

function match(output: string, outIndex: number, candidates: number[]): number {
  const area = frameRaw(output, outIndex, { crop: [1080, 608, 0, 656], gray: true })
  return candidates
    .map((c) => ({ c, err: mse(area, frameRaw(LONG, c, { scale: [1080, 608], gray: true })) }))
    .sort((a, b) => a.err - b.err)[0]!.c
}

describe.skipIf(!process.env['REEL_DOD'])('definition of done (15-minute video)', () => {
  it(
    'template → auto-split 90 s → adjust two splits → export all parts, frame-exact',
    async () => {
      h = await launchApp()
      page = h.page
      await importVideo(h, LONG, '26,973')

      await page.getByTestId('templates-button').click()
      await page.locator('[data-testid=template-card][data-name=Drama] button').first().click()

      await page.getByTestId('auto-split-button').click()
      await page.getByTestId('auto-split-seconds').fill('90')
      const splitStarted = Date.now()
      await page.getByTestId('auto-split-apply').click()
      // Auto-split waits for the audio analysis (started at import) to find pauses.
      await expect.poll(() => project().then((p) => p.splits.length), { timeout: 180_000 }).toBe(9)
      const autoSplitSeconds = (Date.now() - splitStarted) / 1000

      // Adjust two splits by dragging their markers.
      for (const [index, dx] of [
        [2, 40],
        [6, -30],
      ] as const) {
        const marker = page.getByTestId('split-marker').nth(index)
        const box = (await marker.boundingBox())!
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await page.mouse.down()
        await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2, { steps: 6 })
        await page.mouse.up()
      }
      const splits = (await project()).splits
      expect(splits).toHaveLength(9)
      expect(splits[2]).not.toBe(Math.round(270 * (30000 / 1001)))
      expect(splits[6]).not.toBe(Math.round(630 * (30000 / 1001)))

      await stubOpenDialog(h.app, out)
      await page.keyboard.press('Control+e')
      await page.getByRole('button', { name: 'Change…' }).click()
      await page.getByTestId('checks-ok').waitFor()
      const started = Date.now()
      await page.getByTestId('export-start').click()
      await expect
        .poll(
          async () => {
            const q = await queue()
            return q.jobs.length === 10 && !q.running
          },
          { timeout: 20 * 60_000, interval: 2000 },
        )
        .toBe(true)
      const seconds = (Date.now() - started) / 1000
      const state = await queue()
      expect(state.jobs.every((j) => j.status === 'done')).toBe(true)

      const bounds = [0, ...splits, 26973]
      let totalFrames = 0
      for (let i = 0; i < 10; i++) {
        const file = join(out, `long_15min_1080p2997_part_${String(i + 1).padStart(2, '0')}.mp4`)
        const frames = Number(streams(file).find((s) => s.codec_type === 'video')!.nb_frames)
        expect(frames, `part ${i + 1}`).toBe(bounds[i + 1]! - bounds[i]!)
        totalFrames += frames
      }
      expect(totalFrames).toBe(26973)
      // Spot-check the two moved boundaries: frame-exact on both sides.
      for (const i of [2, 6]) {
        const before = join(out, `long_15min_1080p2997_part_${String(i + 1).padStart(2, '0')}.mp4`)
        const after = join(out, `long_15min_1080p2997_part_${String(i + 2).padStart(2, '0')}.mp4`)
        const s = splits[i]!
        const lastIndex = s - bounds[i]! - 1
        expect(match(before, lastIndex, [s - 2, s - 1, s])).toBe(s - 1)
        expect(match(after, 0, [s - 1, s, s + 1])).toBe(s)
      }
      writeFileSync(
        join(tmpdir(), 'reel-dod-result.json'),
        JSON.stringify({ seconds, realtime: 900 / seconds, splits, autoSplitSeconds }),
      )
    },
    30 * 60_000,
  )
})

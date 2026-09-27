import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { QueueState } from '@shared/export'
import { fixture, frameRaw, mse, streams } from '../engine/helpers'
import { blurInputs, importVideo, launchApp, screenshotDir, stubOpenDialog, type AppHandle } from './app'

const SRC = fixture('burned_1080p2997.mp4')
let h: AppHandle
let page: Page
let out: string

const project = () =>
  page.evaluate(() =>
    (window as unknown as { __reel: { project: () => { splits: number[] } } }).__reel.project(),
  )
const queue = () =>
  page.evaluate(() => (window as unknown as { __reel: { queue: () => QueueState } }).__reel.queue())
const status = () => page.getByTestId('fast-split-status').textContent()

async function goToFrame(f: number): Promise<void> {
  const field = page.getByTestId('frame-field')
  await field.click()
  await field.fill(String(f))
  await field.press('Enter')
  await blurInputs(page)
}

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'reel-e2e-fast-'))
  h = await launchApp()
  page = h.page
  await importVideo(h, SRC, '899')
  await page.getByTestId('auto-split-button').click()
  await page.getByTestId('auto-split-seconds').fill('10')
  await page.getByTestId('auto-split-apply').click()
  await page.waitForFunction(
    () =>
      (window as unknown as { __reel: { project: () => { splits: number[] } } }).__reel.project().splits
        .length === 2,
  )
})
afterAll(async () => {
  await h?.close()
  rmSync(out, { recursive: true, force: true })
})

describe('fast split (no re-encoding)', () => {
  it('starts from 10 s auto-split cuts, which are not on keyframes', async () => {
    expect((await project()).splits).toEqual([300, 599])
  })

  it('flags cuts that are not on keyframes and blocks the export', async () => {
    await stubOpenDialog(h.app, out)
    await page.keyboard.press('Control+e')
    await page.getByRole('button', { name: 'Change…' }).click()
    await page.getByRole('button', { name: 'Fast split', exact: true }).click()
    await expect.poll(status, { timeout: 30_000 }).toContain('2 cuts are not on a keyframe.')
    expect(await page.getByTestId('export-start').isDisabled()).toBe(true)
    // Settings that don't apply to a copy are hidden.
    expect(await page.getByTestId('encoder-select').count()).toBe(0)
  })

  it('snaps the cuts to keyframes in one click (undoable), then is ready', async () => {
    await page.getByTestId('snap-keyframes').click()
    await expect.poll(() => project().then((p) => p.splits)).toEqual([250, 500])
    await expect.poll(status).toContain('Ready for a fast split.')
    expect(await page.getByTestId('keyframe-spacing').textContent()).toMatch(/Keyframes about every 7\.5 s/)
  })

  it('shows keyframes on the timeline and snaps new cuts to them', async () => {
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Close export' }).click()
    await expect.poll(() => page.getByTestId('keyframe-ticks').locator('div').count()).toBe(4)
    await goToFrame(700)
    await page.keyboard.press('s')
    await expect.poll(() => project().then((p) => p.splits)).toEqual([250, 500, 750])
  })

  it('exports every part in seconds, frame-exact and untouched', async () => {
    await page.keyboard.press('Control+e')
    await page.getByTestId('fast-split-status').filter({ hasText: 'Ready for a fast split.' }).waitFor()
    const before = (await queue()).batchId
    const started = Date.now()
    await page.getByTestId('export-start').click()
    await expect
      .poll(
        async () => {
          const q = await queue()
          return q.batchId !== before && !q.running
        },
        { timeout: 60_000 },
      )
      .toBe(true)
    const seconds = (Date.now() - started) / 1000
    const state = await queue()
    expect(state.jobs.map((j) => j.status)).toEqual(['done', 'done', 'done', 'done'])
    const bounds = [0, 250, 500, 750, 899]
    for (let i = 0; i < 4; i++) {
      const file = join(out, `burned_1080p2997_part_0${i + 1}.mp4`)
      const v = streams(file).find((s) => s.codec_type === 'video')!
      expect([v.codec_name, v.width, v.height, v.nb_frames]).toEqual([
        'h264',
        1920,
        1080,
        String(bounds[i + 1]! - bounds[i]!),
      ])
      const first = frameRaw(file, 0, { scale: [192, 108], gray: true })
      expect(mse(first, frameRaw(SRC, bounds[i]!, { scale: [192, 108], gray: true }))).toBeLessThan(1)
    }
    expect(seconds).toBeLessThan(10)
    const dir = screenshotDir()
    if (dir) await page.screenshot({ path: join(dir, 'fast-split.png') })
  })

  it('is blocked by anything that changes the picture, with the reason', async () => {
    await page.getByRole('button', { name: 'Close export' }).click()
    await page.getByRole('button', { name: 'Text', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+e')
    await expect
      .poll(status)
      .toContain("Text and image layers can't be added without re-encoding (1 visible).")
    expect(await page.getByTestId('export-start').isDisabled()).toBe(true)
    await page.getByRole('button', { name: 'Close export' }).click()
    await page.keyboard.press('Control+z')
  })

  it('refuses a video that would lose frames when copied (open-GOP HEVC)', async () => {
    await importVideo(h, fixture('hevc_open_gop.mp4'), '299')
    await page.keyboard.press('Control+e')
    await expect.poll(status, { timeout: 60_000 }).toMatch(/would drop frames at the cuts/)
    expect(await page.getByTestId('export-start').isDisabled()).toBe(true)
  })
})

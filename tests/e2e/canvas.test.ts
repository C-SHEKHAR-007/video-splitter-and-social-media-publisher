import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { QueueState } from '@shared/export'
import { fixture, frameRaw, mse, streams } from '../engine/helpers'
import {
  blurInputs,
  importVideo,
  launchApp,
  screenshotDir,
  setCanvas,
  stageScale,
  stubOpenDialog,
  type AppHandle,
} from './app'

const SOURCE = fixture('burned_1080p2997.mp4')
let h: AppHandle
let page: Page
let out: string

interface P {
  canvas: { width: number; height: number; preset: string }
  videoFrame: { x: number; y: number; width: number; height: number }
}
const project = () =>
  page.evaluate(() => (window as unknown as { __reel: { project: () => P } }).__reel.project())
const queue = () =>
  page.evaluate(() => (window as unknown as { __reel: { queue: () => QueueState } }).__reel.queue())

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'reel-e2e-canvas-'))
  h = await launchApp()
  page = h.page
  await importVideo(h, SOURCE, '899')
})
afterAll(async () => {
  await h?.close()
  rmSync(out, { recursive: true, force: true })
})

async function exportCurrentPart(): Promise<QueueState> {
  const before = (await queue()).batchId
  await stubOpenDialog(h.app, out)
  await page.getByTestId('export-part-button').click()
  if (await page.getByTestId('confirm-dialog').count()) await page.getByTestId('confirm-ok').click()
  await expect
    .poll(
      async () => {
        const q = await queue()
        return q.batchId !== before && !q.running
      },
      { timeout: 120_000 },
    )
    .toBe(true)
  return queue()
}

describe('free canvas and video placement', () => {
  it('starts with the canvas at the video size, video filling it', async () => {
    expect((await project()).canvas).toMatchObject({ width: 1920, height: 1080, preset: 'original' })
    expect((await project()).videoFrame).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
  })

  it('switches between presets and a custom size, re-fitting the video', async () => {
    await setCanvas(page, '1:1')
    await expect
      .poll(() => project().then((p) => p.canvas))
      .toMatchObject({ width: 1080, height: 1080, preset: '1:1' })
    expect((await project()).videoFrame).toEqual({ x: 0, y: 236, width: 1080, height: 608 })

    await page.getByTestId('canvas-width').fill('1200')
    await page.getByTestId('canvas-height').fill('801')
    await page.getByTestId('canvas-height').press('Enter')
    await expect
      .poll(() => project().then((p) => p.canvas))
      .toMatchObject({ width: 1200, height: 802, preset: 'custom' })
    expect((await project()).videoFrame).toEqual({ x: 0, y: 64, width: 1200, height: 675 })
    expect(await page.getByTestId('canvas-size').textContent()).toMatch(/^1200 × 802/)
  })

  it('selects the video on the canvas and drags it as one undo step', async () => {
    const k = await stageScale(page)
    const stage = (await page.getByTestId('stage-canvas').boundingBox())!
    const start = (await project()).videoFrame
    // Click inside the video (no layers exist), then drag with Alt to skip snapping.
    const x0 = stage.x + (start.x + start.width / 2) * k
    const y0 = stage.y + (start.y + start.height / 2) * k
    await page.keyboard.down('Alt')
    await page.mouse.move(x0, y0)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) await page.mouse.move(x0 + i * 10, y0 + i * 5)
    await page.mouse.up()
    await page.keyboard.up('Alt')
    await page.getByTestId('video-selection').waitFor()
    const moved = (await project()).videoFrame
    expect(moved.x - start.x).toBeCloseTo(80 / k, -0.5)
    expect(moved.y - start.y).toBeCloseTo(40 / k, -0.5)
    expect([moved.width, moved.height]).toEqual([start.width, start.height])
    await blurInputs(page)
    await page.keyboard.press('Control+z')
    await expect.poll(() => project().then((p) => p.videoFrame)).toEqual(start)
  })

  it('resizes the video from a corner, keeping its aspect ratio', async () => {
    const k = await stageScale(page)
    const start = (await project()).videoFrame
    const se = (await page.locator('[data-testid=video-selection] [data-handle=se]').boundingBox())!
    await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2)
    await page.mouse.down()
    await page.mouse.move(se.x + se.width / 2 - 60, se.y + se.height / 2 - 60, { steps: 6 })
    await page.mouse.up()
    const r = (await project()).videoFrame
    expect(r.width).toBeLessThan(start.width - 60 / k + 30)
    expect(Math.abs(r.height - (r.width * 1080) / 1920)).toBeLessThanOrEqual(1)
    // Top-left corner stays put.
    expect([r.x, r.y]).toEqual([start.x, start.y])
    const dir = screenshotDir()
    if (dir) await page.screenshot({ path: join(dir, 'free-canvas.png') })
  })

  it('exports at the custom canvas size with the video exactly where it was placed', async () => {
    // W resizes around the centre (keeping the aspect ratio); then X/Y place the top-left corner.
    await page.getByTestId('video-w').fill('960')
    await blurInputs(page)
    await page.getByTestId('video-x').fill('100')
    await page.getByTestId('video-y').fill('60')
    await blurInputs(page)
    await expect
      .poll(() => project().then((p) => p.videoFrame))
      .toEqual({ x: 100, y: 60, width: 960, height: 540 })
    const vf = (await project()).videoFrame
    const state = await exportCurrentPart()
    expect(state.jobs[0]!.status).toBe('done')
    const file = join(out, 'burned_1080p2997_part_01.mp4')
    const v = streams(file).find((s) => s.codec_type === 'video')!
    expect([v.width, v.height, v.nb_frames]).toEqual([1200, 802, '899'])
    // The video area in the output is the source frame, scaled into the placed rect.
    const area = frameRaw(file, 300, { crop: [vf.width, vf.height, vf.x, vf.y], gray: true })
    const best = [299, 300, 301]
      .map((c) => ({ c, err: mse(area, frameRaw(SOURCE, c, { scale: [vf.width, vf.height], gray: true })) }))
      .sort((a, b) => a.err - b.err)[0]!
    expect(best.c).toBe(300)
    expect(best.err).toBeLessThan(60)
  })

  it('exports a video that hangs off the canvas (cropped), e.g. Fill on 1:1', async () => {
    await setCanvas(page, '1:1')
    await page.getByTestId('video-row').click()
    await page.getByTestId('video-fill').click()
    await expect
      .poll(() => project().then((p) => p.videoFrame))
      .toEqual({ x: -420, y: 0, width: 1920, height: 1080 })
    const state = await exportCurrentPart()
    expect(state.jobs[0]!.status).toBe('done')
    const file = join(out, 'burned_1080p2997_part_01.mp4')
    const v = streams(file).find((s) => s.codec_type === 'video')!
    expect([v.width, v.height]).toEqual([1080, 1080])
    // The output is the centre 1080 px of the source.
    const outFrame = frameRaw(file, 300, { gray: true })
    const src = frameRaw(SOURCE, 300, { crop: [1080, 1080, 420, 0], gray: true })
    expect(mse(outFrame, src)).toBeLessThan(60)
  })
})

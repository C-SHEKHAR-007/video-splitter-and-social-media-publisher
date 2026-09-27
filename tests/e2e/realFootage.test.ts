import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { QueueState } from '@shared/export'
import { fixture, frameRaw, mse, streams } from '../engine/helpers'
import { blurInputs, launchApp, screenshotDir, stubOpenDialog, type AppHandle } from './app'

const PHONE = fixture('phone_hevc.mp4')
let h: AppHandle
let page: Page
let out: string

const queue = () =>
  page.evaluate(() => (window as unknown as { __reel: { queue: () => QueueState } }).__reel.queue())
const previewState = () => page.getByTestId('preview-video').getAttribute('data-preview')

async function importFile(path: string, frames: string): Promise<void> {
  await stubOpenDialog(h.app, path)
  await page.getByRole('button', { name: /Import video|Replace video/ }).click()
  await page.getByTestId('source-frames').filter({ hasText: frames }).waitFor({ timeout: 15_000 })
}

async function thumb(frame: number): Promise<Buffer> {
  const values = await page.evaluate(async (f) => {
    const video = document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!
    const inFrame = () => Math.floor((video.currentTime * 30000) / 1001 + 1e-6) === f
    const deadline = Date.now() + 5000
    while ((video.seeking || video.readyState < 2 || !inFrame()) && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 20))
    await new Promise((r) => setTimeout(r, 150))
    const c = new OffscreenCanvas(135, 240)
    const ctx = c.getContext('2d')!
    ctx.drawImage(video, 0, 0, 135, 240)
    const d = ctx.getImageData(0, 0, 135, 240).data
    const g: number[] = []
    for (let i = 0; i < d.length; i += 4)
      g.push(Math.round(0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!))
    return g
  }, frame)
  return Buffer.from(values)
}

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'reel-e2e-phone-'))
  h = await launchApp()
  page = h.page
})
afterAll(async () => {
  await h?.close()
  rmSync(out, { recursive: true, force: true })
})

describe('real-world footage', () => {
  it('makes a preview copy for an HEVC phone clip automatically, then plays it', async () => {
    await importFile(PHONE, '179')
    await expect.poll(previewState, { timeout: 60_000 }).toBe('ready')
    await page.waitForFunction(
      () => document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!.readyState >= 2,
    )
    const src = await page.getByTestId('preview-video').getAttribute('src')
    expect(src).toContain('proxies')
    // Portrait phone clip: the Original canvas is its display size.
    expect(await page.getByTestId('canvas-size').textContent()).toMatch(/^1080 × 1920/)
    expect(await page.getByTestId('preview-status').count()).toBe(0)
  })

  it('seeks frame-exactly through the preview copy', async () => {
    for (const target of [0, 90, 178]) {
      const field = page.getByTestId('frame-field')
      await field.click()
      await field.fill(String(target))
      await field.press('Enter')
      await blurInputs(page)
      const shown = await thumb(target)
      const best = [target - 1, target, target + 1]
        .filter((c) => c >= 0 && c < 179)
        .map((c) => ({ c, err: mse(shown, frameRaw(PHONE, c, { scale: [135, 240], gray: true })) }))
        .sort((a, b) => a.err - b.err)[0]!
      expect(best.c, `frame ${target}`).toBe(target)
    }
  })

  it('exports from the original (full resolution) and keeps the computer awake meanwhile', async () => {
    const before = (await queue()).batchId
    await stubOpenDialog(h.app, out)
    await page.getByTestId('export-part-button').click()
    await expect
      .poll(
        async () => {
          const q = await queue()
          return q.batchId !== before && !q.running
        },
        { timeout: 120_000 },
      )
      .toBe(true)
    const file = join(out, 'phone_hevc_part_01.mp4')
    const v = streams(file).find((s) => s.codec_type === 'video')!
    expect([v.width, v.height, v.nb_frames]).toEqual([1080, 1920, '179'])
    const outFrame = frameRaw(file, 90, { scale: [135, 240], gray: true })
    expect(mse(outFrame, frameRaw(PHONE, 90, { scale: [135, 240], gray: true }))).toBeLessThan(40)
    expect(h.logs.some((l) => l.includes('[reel] sleep blocked (export)'))).toBe(true)
    await expect.poll(() => h.logs.some((l) => l.includes('[reel] sleep allowed'))).toBe(true)
  })

  it('reuses the cached preview copy when the clip is opened again', async () => {
    await importFile(fixture('burned_1080p2997.mp4'), '899')
    await expect.poll(previewState).toBe('direct')
    await importFile(PHONE, '179')
    await expect.poll(previewState, { timeout: 5000 }).toBe('ready')
  })

  it('previews iPhone-style HDR through a tone-mapped copy', async () => {
    await importFile(fixture('hdr_hlg.mp4'), '90')
    await expect.poll(previewState, { timeout: 60_000 }).toBe('ready')
    await page.waitForFunction(
      () => document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!.readyState >= 2,
    )
    const dir = screenshotDir()
    if (dir) await page.screenshot({ path: join(dir, 'hdr-preview.png') })
  })
})

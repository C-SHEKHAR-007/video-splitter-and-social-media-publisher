import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanSnapEnv } from '../../scripts/cleanSnapEnv.mjs'
import { ensureFixtures, fixture, frameRaw, mse, pixel, streams } from '../engine/helpers'

const ROOT = resolve(__dirname, '..', '..')
const SOURCE = fixture('burned_1080p2997.mp4')
const THUMB: [number, number] = [192, 108]

let app: ElectronApplication
let page: Page
let home: string

beforeAll(async () => {
  ensureFixtures()
  home = mkdtempSync(join(tmpdir(), 'reel-e2e-'))
  app = await electron.launch({
    args: [ROOT],
    env: { ...cleanSnapEnv(process.env), REEL_HOME: home } as Record<string, string>,
  })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  // Stand in for the native file dialog.
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as unknown as typeof dialog.showOpenDialog
  }, SOURCE)
})

afterAll(async () => {
  await app?.close()
  rmSync(home, { recursive: true, force: true })
})

/** Grayscale thumbnail of the frame the preview is showing. */
async function previewThumb(): Promise<Buffer> {
  const values = await page.evaluate(async ([w, h]) => {
    const video = document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!
    while (video.seeking || video.readyState < 2) await new Promise((r) => setTimeout(r, 20))
    await new Promise((r) => setTimeout(r, 150))
    const canvas = new OffscreenCanvas(w, h)
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(video, 0, 0, w, h)
    const { data } = ctx.getImageData(0, 0, w, h)
    const gray: number[] = []
    for (let i = 0; i < data.length; i += 4)
      gray.push(Math.round(0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!))
    return gray
  }, THUMB)
  return Buffer.from(values)
}

function bestSourceMatch(thumb: Buffer, candidates: number[]): number {
  return candidates
    .map((c) => ({ c, err: mse(thumb, frameRaw(SOURCE, c, { scale: THUMB, gray: true })) }))
    .sort((a, b) => a.err - b.err)[0]!.c
}

async function goToFrame(frame: number): Promise<void> {
  const field = page.getByTestId('frame-field')
  await field.click()
  await field.fill(String(frame))
  await field.press('Enter')
  await expect.poll(() => field.inputValue()).toBe(String(frame))
}

describe('Phase 2 in the real Electron app', () => {
  it('exposes the dev API only through the preload bridge', async () => {
    const shape = await page.evaluate(() => {
      const w = window as unknown as { reel?: { dev?: { spikeExport?: unknown } }; require?: unknown }
      return {
        hasReel: typeof w.reel === 'object',
        hasDev: typeof w.reel?.dev?.spikeExport === 'function',
        hasRequire: typeof w.require,
      }
    })
    expect(shape).toEqual({ hasReel: true, hasDev: true, hasRequire: 'undefined' })
  })

  it('imports a video and shows its probe values', async () => {
    await page.getByRole('button', { name: 'Import video' }).click()
    await expect.poll(() => page.getByTestId('source-frames').textContent(), { timeout: 15_000 }).toBe('899')
    await page.waitForFunction(
      () => document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!.readyState >= 2,
    )
    const box = await page.getByTestId('preview-video').evaluate((v) => {
      const s = (v as HTMLVideoElement).style
      return [s.left, s.top, s.width, s.height]
    })
    expect(box).toEqual(['0px', '656px', '1080px', '608px'])
  })

  it('seeks to exact frames (fix F5)', async () => {
    for (const target of [0, 1, 300, 301, 599, 898]) {
      await goToFrame(target)
      const candidates = [target - 1, target, target + 1].filter((c) => c >= 0 && c < 899)
      expect(bestSourceMatch(await previewThumb(), candidates), `frame ${target}`).toBe(target)
    }
  })

  it('steps one frame with the arrow keys', async () => {
    await goToFrame(300)
    await page.getByTestId('stage-canvas').click()
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => page.getByTestId('frame-field').inputValue()).toBe('301')
    expect(bestSourceMatch(await previewThumb(), [300, 301, 302])).toBe(301)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expect.poll(() => page.getByTestId('frame-field').inputValue()).toBe('299')
    expect(bestSourceMatch(await previewThumb(), [298, 299, 300])).toBe(299)
  })

  it('plays and pauses with Space', async () => {
    await page.keyboard.press('Space')
    await page.waitForTimeout(700)
    await page.keyboard.press('Space')
    const frame = Number(await page.getByTestId('frame-field').inputValue())
    expect(frame).toBeGreaterThan(305)
    expect(await page.getByTestId('preview-video').evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true)
  })

  it('runs the pipeline spike end to end: canvas PNG → IPC → ffmpeg → frame-exact MP4', async () => {
    const shotDir = process.env['REEL_SCREENSHOT_DIR']
    if (shotDir) await page.screenshot({ path: join(shotDir, 'phase2-app.png') })

    await page.getByTestId('spike-run').click()
    const result = page.getByTestId('spike-result')
    await result.waitFor({ timeout: 120_000 })
    expect(await result.getAttribute('data-ok'), (await result.textContent()) ?? '').toBe('true')
    const out = (await result.getAttribute('data-output'))!
    if (shotDir) await page.screenshot({ path: join(shotDir, 'phase2-spike.png') })

    const video = streams(out).find((s) => s.codec_type === 'video')!
    expect([video.width, video.height, video.nb_frames]).toEqual([1080, 1920, '300'])
    expect(streams(out).some((s) => s.codec_type === 'audio')).toBe(true)

    const area = (file: string, n: number, crop?: boolean) =>
      frameRaw(file, n, crop ? { crop: [1080, 608, 0, 656], gray: true } : { scale: [1080, 608], gray: true })
    const match = (outIndex: number, candidates: number[]) =>
      candidates
        .map((c) => ({ c, err: mse(area(out, outIndex, true), area(SOURCE, c)) }))
        .sort((a, b) => a.err - b.err)[0]!.c
    expect(match(0, [299, 300, 301])).toBe(300)
    expect(match(299, [598, 599, 600])).toBe(599)

    // Inside the #FF0050 box, clear of the "SPIKE" text; and the background.
    const [r, g, b] = pixel(out, 0, 120, 280)
    expect(
      [Math.abs(r - 255), Math.abs(g), Math.abs(b - 80)].every((d) => d <= 3),
      `box ${r},${g},${b}`,
    ).toBe(true)
    for (const c of pixel(out, 0, 540, 1800)) expect(Math.abs(c - 16)).toBeLessThanOrEqual(3)
    // The white "logo" square drawn over the video's bottom edge.
    for (const c of pixel(out, 0, 880, 1250)) expect(c).toBeGreaterThanOrEqual(250)
  })
})

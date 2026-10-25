import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanSnapEnv } from '../../scripts/cleanSnapEnv.mjs'
import { ensureFixtures, fixture, frameRaw, mse } from '../engine/helpers'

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
    env: {
      ...cleanSnapEnv(process.env),
      REEL_HOME: home,
      REEL_WORKSPACE: join(home, 'workspace'),
      REEL_QUIT_WITHOUT_ASKING: '1',
    } as Record<string, string>,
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
/** Grayscale thumbnail of the frame the preview shows, once its clock is inside `frame` (29.97 fps). */
async function previewThumb(frame: number): Promise<Buffer> {
  const values = await page.evaluate(
    async ([w, h, f]) => {
      const video = document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!
      const inFrame = () => Math.floor((video.currentTime * 30000) / 1001 + 1e-6) === f
      const deadline = Date.now() + 5000
      while ((video.seeking || video.readyState < 2 || !inFrame()) && Date.now() < deadline)
        await new Promise((r) => setTimeout(r, 20))
      await new Promise((r) => setTimeout(r, 150))
      const canvas = new OffscreenCanvas(w, h)
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(video, 0, 0, w, h)
      const { data } = ctx.getImageData(0, 0, w, h)
      const gray: number[] = []
      for (let i = 0; i < data.length; i += 4)
        gray.push(Math.round(0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!))
      return gray
    },
    [...THUMB, frame] as const,
  )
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
  it('exposes only the preload bridge to the page (no Node)', async () => {
    const shape = await page.evaluate(() => {
      const w = window as unknown as {
        reel?: { appInfo?: { dev?: boolean } }
        __reel?: unknown
        require?: unknown
        process?: unknown
      }
      return {
        hasReel: typeof w.reel === 'object',
        dev: w.reel?.appInfo?.dev,
        hooks: typeof w.__reel,
        require: typeof w.require,
        process: typeof w.process,
      }
    })
    expect(shape).toEqual({
      hasReel: true,
      dev: true,
      hooks: 'object',
      require: 'undefined',
      process: 'undefined',
    })
  })

  it('imports a video and shows its probe values', async () => {
    await page.getByTestId('mode-studio').click() // the app opens on Home
    await page.getByTestId('welcome-import').click()
    await expect.poll(() => page.getByTestId('source-frames').textContent(), { timeout: 15_000 }).toBe('899')
    await page.waitForFunction(
      () => document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!.readyState >= 2,
    )
    const box = () =>
      page.getByTestId('preview-video').evaluate((v) => {
        const s = (v as HTMLVideoElement).style
        return [s.left, s.top, s.width, s.height]
      })
    // A new project's canvas is the video's own size, and the video fills it.
    expect(await page.getByTestId('canvas-size').textContent()).toMatch(/^1920 × 1080/)
    expect(await box()).toEqual(['0px', '0px', '1920px', '1080px'])
    // 9:16 is one click away; the video is fitted into it.
    await page.keyboard.press('Escape')
    await page.getByTestId('canvas-9:16').click()
    await expect.poll(box).toEqual(['0px', '656px', '1080px', '608px'])
  })

  it('seeks to exact frames (fix F5)', async () => {
    for (const target of [0, 1, 300, 301, 599, 898]) {
      await goToFrame(target)
      const candidates = [target - 1, target, target + 1].filter((c) => c >= 0 && c < 899)
      expect(bestSourceMatch(await previewThumb(target), candidates), `frame ${target}`).toBe(target)
    }
  })

  it('steps one frame with the arrow keys', async () => {
    await goToFrame(300)
    // Nothing selected: arrows step frames (with the video or a layer selected they nudge it).
    await page.keyboard.press('Escape')
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => page.getByTestId('frame-field').inputValue()).toBe('301')
    expect(bestSourceMatch(await previewThumb(301), [300, 301, 302])).toBe(301)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expect.poll(() => page.getByTestId('frame-field').inputValue()).toBe('299')
    expect(bestSourceMatch(await previewThumb(299), [298, 299, 300])).toBe(299)
  })

  it('plays and pauses with Space', async () => {
    await page.keyboard.press('Space')
    await page.waitForTimeout(700)
    await page.keyboard.press('Space')
    const frame = Number(await page.getByTestId('frame-field').inputValue())
    expect(frame).toBeGreaterThan(305)
    expect(await page.getByTestId('preview-video').evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true)
  })
})

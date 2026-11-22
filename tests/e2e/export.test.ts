import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { QueueState } from '@shared/export'
import { audioPeakDb, fixture, frameRaw, mse, pixel, streams } from '../engine/helpers'
import { blurInputs, importVideo, launchApp, screenshotDir, setCanvas, type AppHandle } from './app'

const SOURCE = fixture('burned_1080p2997.mp4')
let h: AppHandle
let page: Page
/** The last export's run folder. */
let out: string

beforeAll(async () => {
  h = await launchApp()
  page = h.page
  await importVideo(h, SOURCE, '899')
  await setCanvas(page, '9:16')
})
afterAll(async () => {
  await h?.close()
})

const queue = () =>
  page.evaluate(() => (window as unknown as { __reel: { queue: () => QueueState } }).__reel.queue())

async function goToFrame(f: number): Promise<void> {
  const field = page.getByTestId('frame-field')
  await field.click()
  await field.fill(String(f))
  await field.press('Enter')
  await blurInputs(page)
  // Under load the seek can land after the next key press: wait until the playhead is there.
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { __reel: { currentFrame: () => number } }).__reel.currentFrame(),
      ),
    )
    .toBe(f)
}

/** Waits for a batch newer than `previous` to be submitted and finish. */
async function waitForNewBatch(previous: string | null, timeout = 120_000): Promise<QueueState> {
  await expect
    .poll(
      async () => {
        const q = await queue()
        return q.batchId !== previous && !q.running
      },
      { timeout },
    )
    .toBe(true)
  const state = await queue()
  out = state.runDir!
  return state
}

/** Which source frame best matches an output frame's video area (1080×608 at y=656). */
function match(output: string, outIndex: number, candidates: number[]): number {
  const area = frameRaw(output, outIndex, { crop: [1080, 608, 0, 656], gray: true })
  return candidates
    .map((c) => ({ c, err: mse(area, frameRaw(SOURCE, c, { scale: [1080, 608], gray: true })) }))
    .sort((a, b) => a.err - b.err)[0]!.c
}

describe('Phase 5: exporting a part through the real app', () => {
  it('builds a design with a per-part title, then splits into three parts', async () => {
    await page.getByRole('button', { name: 'Text', exact: true }).click()
    const input = page.getByTestId('text-input')
    await input.click()
    await input.fill('Part {part}/{total}')
    await page.getByTestId('box-toggle').check()
    await blurInputs(page)
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Logo', exact: true }).click()
    await (await chooser).setFiles(fixture('logo.png'))
    await page.keyboard.press('Escape')
    for (const f of [300, 600]) {
      await goToFrame(f)
      await page.keyboard.press('s')
    }
    await expect.poll(() => page.getByTestId('part-card').count()).toBe(3)
  })

  it('exports the part under the playhead: frame-exact, 1080×1920, with audio fades', async () => {
    await goToFrame(450)
    const before = (await queue()).batchId
    await page.getByTestId('export-part-button').click()
    const state = await waitForNewBatch(before)
    expect(state.jobs.map((j) => [j.label, j.status])).toEqual([['Part 2', 'done']])
    // Into the project's workspace folder: <workspace>/projects/<name>/exports/<date time>/
    expect(dirname(out)).toBe(join(h.home, 'workspace', 'projects', 'burned_1080p2997', 'exports'))
    const file = join(out, 'burned_1080p2997_part_02.mp4')
    expect(existsSync(file)).toBe(true)

    const v = streams(file).find((s) => s.codec_type === 'video')!
    expect([v.width, v.height, v.nb_frames, v.color_space]).toEqual([1080, 1920, '300', 'bt709'])
    expect(match(file, 0, [299, 300, 301])).toBe(300)
    expect(match(file, 299, [598, 599, 600])).toBe(599)

    // The 1 kHz tone fades in over 10 ms: the first 2 ms are much quieter than the steady tone.
    expect(audioPeakDb(file, 0, 0.002)).toBeLessThan(audioPeakDb(file, 1, 0.05) - 6)
    // The logo (gold) and the title box (#FF2D6F) are in the exported frame.
    const [r, g, b] = pixel(file, 0, 920, 1760)
    expect(r).toBeGreaterThan(235)
    expect(Math.abs(g - 196)).toBeLessThan(12)
    expect(b).toBeLessThan(25)
  })

  it('matches the preview in the WYSIWYG test frame (PLAN §7.5)', async () => {
    await goToFrame(450)
    await page.getByTestId('test-frame-button').click()
    const dialog = page.getByTestId('test-frame-dialog')
    await expect.poll(() => dialog.getAttribute('data-status'), { timeout: 60_000 }).toBe('done')
    const m = page.getByTestId('test-frame-metrics')
    const overlayMatch = Number(await m.getAttribute('data-overlay-match'))
    const overlayMean = Number(await m.getAttribute('data-overlay-mean'))
    const videoMatch = Number(await m.getAttribute('data-video-match'))
    const dir = screenshotDir()
    if (dir) await page.screenshot({ path: join(dir, 'phase5-testframe.png') })
    expect(overlayMatch).toBeGreaterThan(0.995)
    expect(overlayMean).toBeLessThan(1.5)
    await page.getByRole('button', { name: 'Close' }).click()
    // The video area differs by design (bilinear preview vs lanczos + H.264), so its bar is lower.
    expect(videoMatch).toBeGreaterThan(0.9)
  })

  it('never overwrites: exporting again makes a new dated folder', async () => {
    const first = out
    const before = (await queue()).batchId
    await new Promise((r) => setTimeout(r, 1100)) // folder names have one-second resolution
    await page.getByTestId('export-part-button').click()
    const state = await waitForNewBatch(before)
    expect(state.jobs[0]!.status).toBe('done')
    expect(out).not.toBe(first)
    expect(existsSync(join(first, 'burned_1080p2997_part_02.mp4'))).toBe(true)
    expect(readdirSync(out).filter((n) => n.endsWith('.mp4'))).toEqual(['burned_1080p2997_part_02.mp4'])
  })

  it('refuses to export an excluded part', async () => {
    await page.getByTestId('part-exclude').nth(1).click()
    await page.getByTestId('export-part-button').click()
    await expect.poll(() => page.getByTestId('toast').textContent()).toBe('This part is excluded from export')
    await page.getByTestId('part-exclude').nth(1).click()
  })

  it('keeps exporting across a window reload and reconnects to the queue (fix A2)', async () => {
    await goToFrame(700)
    const before = (await queue()).batchId
    await page.getByTestId('export-part-button').click()
    await expect.poll(async () => (await queue()).jobs[0]?.status, { timeout: 30_000 }).toBe('rendering')
    await page.reload()
    await page.waitForLoadState('domcontentloaded')
    await expect.poll(async () => (await queue()).running, { timeout: 10_000 }).toBe(true)
    await page.getByTestId('export-status').waitFor()
    const state = await waitForNewBatch(before)
    expect(state.jobs[0]!.status).toBe('done')
    expect(
      streams(join(out, 'burned_1080p2997_part_03.mp4')).find((s) => s.codec_type === 'video')!.nb_frames,
    ).toBe('299')
  })
})

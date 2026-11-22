import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { QueueState } from '@shared/export'
import { fixture, streams } from '../engine/helpers'
import { importVideo, launchApp, screenshotDir, type AppHandle } from './app'

let h: AppHandle
let page: Page

interface P {
  splits: number[]
  layers: { type: string }[]
  source: { path: string } | null
}
const project = () =>
  page.evaluate(() => (window as unknown as { __reel: { project: () => P } }).__reel.project())
const queue = () =>
  page.evaluate(() => (window as unknown as { __reel: { queue: () => QueueState } }).__reel.queue())

/** Drops a real file from disk (like a file manager would) through a DataTransfer. */
async function dropFile(path: string): Promise<void> {
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.id = 'e2e-drop-source'
    input.style.display = 'none'
    document.body.append(input)
  })
  await page.setInputFiles('#e2e-drop-source', path)
  await page.evaluate(() => {
    const input = document.getElementById('e2e-drop-source') as HTMLInputElement
    const dt = new DataTransfer()
    dt.items.add(input.files![0]!)
    window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }))
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    input.remove()
  })
}

async function autoSplit(seconds: number, quiet: boolean): Promise<void> {
  await page.getByTestId('auto-split-button').click()
  const box = page.getByTestId('quiet-cuts')
  if (quiet) await box.check()
  else await box.uncheck()
  await page.getByTestId('auto-split-seconds').fill(String(seconds))
  await page.getByTestId('auto-split-apply').click()
  if (await page.getByTestId('auto-split-confirm').count())
    await page.getByTestId('auto-split-confirm').click()
}

beforeAll(async () => {
  h = await launchApp()
  page = h.page
  await importVideo(h, fixture('pauses_30s.mp4'), '900')
})
afterAll(async () => {
  await h?.close()
})

describe('smarter cuts', () => {
  it('shows the audio waveform and a filmstrip on the timeline', async () => {
    await page.getByTestId('waveform').waitFor({ timeout: 30_000 })
    // Tiles follow the zoom (about 64 px each); every tile on screen gets its thumbnail.
    const tiles = page.locator('[data-testid=filmstrip] > div')
    await expect.poll(() => tiles.count()).toBeGreaterThanOrEqual(8)
    await expect
      .poll(
        async () => (await page.getByTestId('filmstrip').locator('img').count()) === (await tiles.count()),
        {
          timeout: 30_000,
        },
      )
      .toBe(true)
    const dir = screenshotDir()
    if (dir) await page.screenshot({ path: join(dir, 'smart-timeline.png') })
  })

  it('moves auto-split cuts to the pauses in the audio', async () => {
    await autoSplit(10, true)
    await expect.poll(() => project().then((p) => p.splits.length)).toBe(2)
    const [a, b] = (await project()).splits
    // Pauses are at 12–13 s and 21.5–22 s (30 fps): cuts land inside them, not at 10 s and 20 s.
    expect(a).toBeGreaterThanOrEqual(12 * 30)
    expect(a).toBeLessThanOrEqual(13 * 30)
    expect(b).toBeGreaterThanOrEqual(21.5 * 30)
    expect(b).toBeLessThanOrEqual(22 * 30)
    await expect.poll(() => page.getByTestId('toast').textContent()).toContain('2 cuts moved to a pause')
  })

  it('cuts exactly every N seconds when the option is off', async () => {
    await autoSplit(10, false)
    await expect.poll(() => project().then((p) => p.splits)).toEqual([300, 600])
  })
})

describe('usability', () => {
  it('opens a video dropped on the window', async () => {
    await dropFile(fixture('burned_1080p2997.mp4'))
    await page.getByTestId('source-frames').filter({ hasText: '899' }).waitFor({ timeout: 15_000 })
    // Copied into the open project's folder, like any import.
    expect((await project()).source?.path).toBe(
      join(h.home, 'workspace', 'projects', 'pauses_30s', 'source', 'burned_1080p2997.mp4'),
    )
  })

  it('adds a dropped image as a layer', async () => {
    await dropFile(fixture('logo.png'))
    await expect.poll(() => project().then((p) => p.layers.map((l) => l.type))).toEqual(['image'])
    await page.keyboard.press('Delete')
  })

  it('lists the keyboard shortcuts with ?', async () => {
    await page.keyboard.press('Escape')
    await page.keyboard.press('?')
    await page.getByTestId('shortcuts').waitFor()
    expect(await page.getByTestId('shortcuts').textContent()).toContain('Split at the playhead')
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByTestId('shortcuts').count()).toBe(0)
  })

  it('retries parts that were cancelled', async () => {
    await autoSplit(10, false)
    await page.keyboard.press('Control+e')
    await page.getByRole('button', { name: 'High' }).click()
    await page.getByTestId('checks-ok').waitFor()
    const first = (await queue()).batchId
    await page.getByTestId('export-start').click()
    await expect.poll(async () => (await queue()).jobs[0]?.status, { timeout: 30_000 }).toBe('rendering')
    await page.getByTestId('cancel-all').click()
    // Cancelling stops ffmpeg (SIGTERM, then SIGKILL after 3 s) and deletes partial files.
    await expect
      .poll(
        async () => {
          const q = await queue()
          return q.batchId !== first && !q.running
        },
        { timeout: 15_000 },
      )
      .toBe(true)
    const cancelled = (await queue()).jobs.filter((j) => j.status === 'cancelled').length
    expect(cancelled).toBeGreaterThanOrEqual(2)

    await page.getByRole('button', { name: 'Fast', exact: true }).click()
    const second = (await queue()).batchId
    await page.getByTestId('retry-failed').click()
    await expect
      .poll(
        async () => {
          const q = await queue()
          return q.batchId !== second && !q.running
        },
        { timeout: 120_000 },
      )
      .toBe(true)
    const retried = await queue()
    expect(retried.jobs).toHaveLength(cancelled)
    expect(retried.jobs.every((j) => j.status === 'done')).toBe(true)
    for (const j of retried.jobs)
      expect(streams(j.outputPath).find((s) => s.codec_type === 'video')).toBeDefined()
  })
})

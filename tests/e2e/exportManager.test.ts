import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { QueueState } from '@shared/export'
import { fixture, streams } from '../engine/helpers'
import { blurInputs, importVideo, launchApp, screenshotDir, setCanvas, type AppHandle } from './app'

let h: AppHandle
let page: Page
/** The last export's run folder. */
let out: string

beforeAll(async () => {
  h = await launchApp()
  page = h.page
  await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
  await setCanvas(page, '9:16')
  await page.getByTestId('safe-area-toggle').check()
  // Three 10 s parts and a per-part title.
  await page.getByTestId('auto-split-button').click()
  await page.getByTestId('auto-split-seconds').fill('10')
  await page.getByTestId('auto-split-apply').click()
  await page.getByRole('button', { name: 'Text', exact: true }).click()
  await page.getByTestId('text-input').fill('Part {part}/{total}')
  await blurInputs(page)
  await page.keyboard.press('Escape')
})
afterAll(async () => {
  await h?.close()
})

const queue = () =>
  page.evaluate(() => (window as unknown as { __reel: { queue: () => QueueState } }).__reel.queue())
const checks = () => page.getByTestId('checks').locator('li').allTextContents()

async function waitForNewBatch(previous: string | null, timeout = 180_000): Promise<QueueState> {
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

describe('Phase 6: export manager drawer', () => {
  it('opens with Ctrl+E, ready to export into the project folder', async () => {
    await page.keyboard.press('Control+e')
    await page.getByTestId('export-drawer').waitFor()
    expect(await page.getByTestId('export-part-check').count()).toBe(3)
    expect(await page.getByTestId('output-dir').textContent()).toBe(
      '…/burned_1080p2997/exports/‹date and time›/',
    )
    await page.getByTestId('checks-ok').waitFor()
    expect(await page.getByTestId('export-start').textContent()).toBe('Export 3 parts')
    expect(await page.getByTestId('export-estimate').textContent()).toMatch(/30s of video · ≈ \d+ MB/)
  })

  it('previews file names from the pattern', async () => {
    await page.getByTestId('filename-pattern').fill('{name}_ep{n:02}')
    await expect
      .poll(() => page.getByTestId('filename-preview').textContent())
      .toBe('burned_1080p2997_ep01.mp4')
    expect(await page.getByTestId('export-file-name').allTextContents()).toEqual([
      'burned_1080p2997_ep01.mp4',
      'burned_1080p2997_ep02.mp4',
      'burned_1080p2997_ep03.mp4',
    ])
  })

  it('warns about text that overflows in any part, and about the safe area', async () => {
    await page
      .getByTestId('export-drawer')
      .locator('div.bg-black\\/40')
      .click({ position: { x: 10, y: 10 } })
    await page.getByTestId('layer-row').first().click()
    await page.getByTestId('auto-fit').uncheck()
    await page.getByTestId('font-size').fill('300')
    await page.getByTestId('layer-y').fill('-200')
    await blurInputs(page)
    await page.keyboard.press('Control+e')
    await expect
      .poll(checks)
      .toEqual(
        expect.arrayContaining([
          expect.stringMatching(/“Text” text doesn't fit its box in every part/),
          expect.stringMatching(/Outside the safe area .*: Text\./),
        ]),
      )
    // Warnings don't block.
    expect(await page.getByTestId('export-start').isDisabled()).toBe(false)
    await page.keyboard.press('Escape')
    await page
      .getByTestId('export-drawer')
      .locator('div.bg-black\\/40')
      .click({ position: { x: 10, y: 10 } })
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
  })

  it('exports a subset at 720×1280, keeping the part numbers', async () => {
    await page.keyboard.press('Control+e')
    await page.getByTestId('export-part-check').nth(1).uncheck()
    await page.getByRole('button', { name: '66.7%' }).click()
    await expect.poll(() => page.getByTestId('output-size').textContent()).toBe('720 × 1280')
    await expect.poll(() => page.getByTestId('export-start').textContent()).toBe('Export 2 parts')
    await page.getByTestId('checks-ok').waitFor()
    const before = (await queue()).batchId
    await page.getByTestId('export-start').click()
    await page.getByTestId('queue-jobs').waitFor()
    const state = await waitForNewBatch(before)
    expect(state.jobs.map((j) => [j.label, j.status])).toEqual([
      ['Part 1', 'done'],
      ['Part 3', 'done'],
    ])
    for (const [name, frames] of [
      ['burned_1080p2997_ep01.mp4', '300'],
      ['burned_1080p2997_ep03.mp4', '300'],
    ] as const) {
      const v = streams(join(out, name)).find((s) => s.codec_type === 'video')!
      expect([v.width, v.height, v.nb_frames]).toEqual([720, 1280, frames])
    }
    expect(existsSync(join(out, 'burned_1080p2997_ep02.mp4'))).toBe(false)
    await page.getByTestId('open-output').waitFor()
    const dir = screenshotDir()
    if (dir) await page.screenshot({ path: join(dir, 'phase6-drawer.png') })
  })

  it('cancels a running batch and leaves no partial files', async () => {
    await page.getByTestId('export-part-check').nth(1).check()
    await page.getByRole('button', { name: '100%' }).click()
    await page.getByRole('button', { name: 'High' }).click()
    await page.getByTestId('filename-pattern').fill('{name}_cancel{n}')
    await page.getByTestId('checks-ok').waitFor()
    const before = (await queue()).batchId
    await page.getByTestId('export-start').click()
    await expect.poll(async () => (await queue()).jobs[0]?.status, { timeout: 30_000 }).toBe('rendering')
    await page.getByTestId('cancel-all').click()
    const state = await waitForNewBatch(before)
    expect(state.jobs.every((j) => j.status === 'cancelled')).toBe(true)
    for (const n of [1, 2, 3]) expect(existsSync(join(out, `burned_1080p2997_cancel${n}.mp4`))).toBe(false)
  })

  it('resumes the cancelled parts with the same names, even after the design changed', async () => {
    const cancelledRun = out
    // Editing after the fact must not change what a retry produces.
    await page.getByTestId('filename-pattern').fill('{name}_changed{n}')
    const before = (await queue()).batchId
    await page.getByTestId('retry-failed').click()
    const state = await waitForNewBatch(before)
    expect(out).toBe(cancelledRun)
    expect(state.jobs.map((j) => j.status)).toEqual(['done', 'done', 'done'])
    for (const n of [1, 2, 3]) expect(existsSync(join(out, `burned_1080p2997_cancel${n}.mp4`))).toBe(true)
    expect(existsSync(join(out, 'burned_1080p2997_changed1.mp4'))).toBe(false)
  }, 240_000)

  it('lists every export in History', async () => {
    await page
      .getByTestId('export-drawer')
      .locator('div.bg-black\\/40')
      .click({ position: { x: 10, y: 10 } })
    await page.getByTestId('history-button').click()
    await page.getByTestId('history-dialog').waitFor()
    await expect.poll(() => page.getByTestId('history-run').count()).toBe(2)
    expect(
      await page
        .getByTestId('history-run')
        .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-status'))),
    ).toEqual(['done', 'done'])
    const events = await page
      .getByTestId('history-events')
      .locator('li')
      .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-type')))
    expect(events).toEqual([
      'export-finished',
      'export-retried',
      'export-finished',
      'export-started',
      'export-finished',
      'export-started',
      'source-imported',
      'created',
    ])
    expect(await page.getByTestId('history-retry').count()).toBe(0)
    const dir = screenshotDir()
    if (dir) await page.screenshot({ path: join(dir, 'history.png') })
    await page.getByRole('button', { name: 'Close history' }).click()
    await page.keyboard.press('Control+e')
  })

  it('offers NVENC when this machine can use it, and exports with it', async () => {
    // Labels include the speed measured on this machine once the quick benchmark finishes.
    await expect
      .poll(() => page.getByTestId('encoder-select').locator('option').first().textContent(), {
        timeout: 30_000,
      })
      .toMatch(/^x264 \(CPU\) · [\d.]+× realtime$/)
    const options = await page.getByTestId('encoder-select').locator('option').allTextContents()
    expect(await page.getByTestId('export-estimate').textContent()).toMatch(/ · about \d/)
    if (!options.some((o) => o.startsWith('NVIDIA NVENC (GPU)'))) return
    await page.getByTestId('encoder-select').selectOption('h264_nvenc')
    await page.getByRole('button', { name: 'Balanced' }).click()
    await page.getByTestId('filename-pattern').fill('{name}_nvenc{n}')
    await page.getByTestId('export-part-check').nth(1).uncheck()
    await page.getByTestId('export-part-check').nth(2).uncheck()
    await page.getByTestId('checks-ok').waitFor()
    const before = (await queue()).batchId
    await page.getByTestId('export-start').click()
    const state = await waitForNewBatch(before)
    expect(state.jobs.map((j) => j.status)).toEqual(['done'])
    const v = streams(join(out, 'burned_1080p2997_nvenc1.mp4')).find((s) => s.codec_type === 'video')!
    expect([v.width, v.height, v.nb_frames]).toEqual([1080, 1920, '300'])
  })
})

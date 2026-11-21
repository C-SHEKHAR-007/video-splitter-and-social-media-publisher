import type { Page } from 'playwright-core'
import type { QueueState } from '@shared/export'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixture } from '../engine/helpers'
import { importVideo, launchApp, type AppHandle } from './app'

// Exporting only some parts with "After export": captions carry the number the design shows
// ("Part 2/3"), not the part's place in this export ("Part 1/2"). Mock Meta, nothing posted.
let h: AppHandle
let page: Page
const errors: string[] = []

const call = <T>(method: string, params: unknown = {}) =>
  page.evaluate(
    ([m, p]) =>
      (
        window as unknown as { reel: { publishing: { call: (m: string, p: unknown) => Promise<unknown> } } }
      ).reel.publishing.call(m as string, p) as Promise<unknown>,
    [method, params] as const,
  ) as Promise<T>
const queue = () =>
  page.evaluate(() => (window as unknown as { __reel: { queue: () => QueueState } }).__reel.queue())

beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' } })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
  await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
})
afterAll(async () => {
  await h?.close()
})

describe('After export numbers, exporting only some parts', () => {
  it('parts 2 and 3 of 3 are captioned "Part 2/3" and "Part 3/3"', async () => {
    await page.getByTestId('auto-split-button').click()
    await page.getByTestId('auto-split-seconds').fill('10')
    await page.getByTestId('auto-split-apply').click()
    if (await page.getByTestId('auto-split-confirm').count())
      await page.getByTestId('auto-split-confirm').click()
    await expect.poll(() => page.getByTestId('part-card').count()).toBe(3)

    await page.keyboard.press('Control+e')
    await page.getByTestId('export-part-check').first().uncheck()
    const enabled = page.getByTestId('after-export-enabled')
    if (!(await enabled.isChecked())) await enabled.check()
    await page.getByTestId('after-export-caption').fill('Part {part}/{total}')
    // The example under the template shows the first part being exported, as its design numbers it.
    await expect.poll(() => page.getByTestId('after-export').textContent()).toContain('“Part 2/3”')
    await page.getByTestId('checks-ok').waitFor({ timeout: 30_000 })
    const before = (await queue()).batchId
    await page.getByTestId('export-start').click()
    await expect
      .poll(
        async () => {
          const q = await queue()
          return q.batchId !== before && !q.running
        },
        { timeout: 180_000 },
      )
      .toBe(true)
    await expect
      .poll(
        async () =>
          (await call<{ items: Array<{ caption: string | null }> }>('listVideos', {})).items
            .map((v) => v.caption)
            .sort(),
        { timeout: 30_000 },
      )
      .toEqual(['Part 2/3', 'Part 3/3'])
    expect(errors).toEqual([])
  }, 240_000)
})

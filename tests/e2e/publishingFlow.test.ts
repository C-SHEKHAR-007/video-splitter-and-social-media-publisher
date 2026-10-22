import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { QueueState } from '@shared/export'
import { fixture } from '../engine/helpers'
import { importVideo, launchApp, type AppHandle } from './app'

// The road a new user takes, through the UI only, on mock Meta (nothing leaves the machine):
// set up → export with "send to publishing" → see that nothing is on Facebook yet → connect →
// Send to Facebook → turn on autopilot → the next export goes to Facebook by itself → Instagram posts.
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `flow-${name}.png`) })
}
const queue = () =>
  page.evaluate(() => (window as unknown as { __reel: { queue: () => QueueState } }).__reel.queue())
const call = <T>(method: string, params: unknown = {}) =>
  page.evaluate(
    ([m, p]) =>
      (
        window as unknown as { reel: { publishing: { call: (m: string, p: unknown) => Promise<unknown> } } }
      ).reel.publishing.call(m as string, p) as Promise<unknown>,
    [method, params] as const,
  ) as Promise<T>
const states = async () =>
  (await call<{ items: Array<{ state: string; instagram: { state: string } | null }> }>('listVideos', {}))
    .items

async function exportParts(seconds: number, expected: number): Promise<void> {
  await page.getByTestId('mode-studio').click()
  await page.getByTestId('auto-split-button').click()
  await page.getByTestId('auto-split-seconds').fill(String(seconds))
  await page.getByTestId('auto-split-apply').click()
  if (await page.getByTestId('auto-split-confirm').count())
    await page.getByTestId('auto-split-confirm').click()
  await expect.poll(() => page.getByTestId('part-card').count()).toBe(expected)
  await page.keyboard.press('Control+e')
  const enabled = page.getByTestId('after-export-enabled')
  if (!(await enabled.isChecked())) await enabled.check()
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
  await page.getByRole('button', { name: 'Close export' }).click()
}

beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' } })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
  await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
  await page.getByTestId('preset-fb-ig-reel').click()
  // Fast background checks for the test (the default is every 30 s).
  await call('updateSettings', { values: { WORKER_INTERVAL_SECONDS: '5', MIN_UPLOAD_GAP_SECONDS: '0' } })
})
afterAll(async () => {
  await h?.close()
})

describe('publishing, the whole road through the UI (mock Meta)', () => {
  it('guides set-up: Page not connected yet', async () => {
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-home').click()
    await page.getByTestId('setup-guide').waitFor()
    const done = await page
      .getByTestId('setup-step')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-done')))
    // Facebook, Instagram, something to post: none done yet.
    expect(done).toEqual(['false', 'false', 'false'])
    await shot('setup')
  })

  it('exports two parts into publishing; Home says they are not on Facebook yet', async () => {
    await exportParts(15, 2)
    await expect.poll(async () => (await states()).length, { timeout: 30_000 }).toBe(2)
    await page.getByTestId('mode-publish').click()
    // Facebook and Instagram connect separately, each on its own screen.
    await page.getByTestId('publish-nav-facebook').click()
    await page.getByTestId('connect-facebook').click()
    await page.getByTestId('facebook-card').filter({ hasText: 'Mock Page' }).waitFor({ timeout: 20_000 })
    await page.getByTestId('publish-nav-instagram').click()
    await page.getByTestId('link-instagram-page').click()
    await page.getByTestId('instagram-card').filter({ hasText: 'mock.reels' }).waitFor({ timeout: 15_000 })
    await page.getByTestId('publish-nav-home').click()
    await expect.poll(() => page.getByTestId('setup-guide').count()).toBe(0)
    await page
      .getByTestId('attention-facebook-pending')
      .filter({ hasText: 'not sent to Facebook yet' })
      .waitFor()
    await shot('pending')
  })

  it('sends them to Facebook from Home, where Facebook schedules them', async () => {
    await page.getByTestId('send-to-facebook').click()
    await page
      .getByTestId('publish-plan')
      .filter({ hasText: 'Schedule on Facebook' })
      .waitFor({ timeout: 15_000 })
    await page.getByTestId('publish-confirm').click()
    await page.getByTestId('job-panel').filter({ hasText: 'succeeded' }).waitFor({ timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect
      .poll(async () => (await states()).map((v) => v.state), { timeout: 15_000 })
      .toEqual(['SCHEDULED', 'SCHEDULED'])
    await expect.poll(() => page.getByTestId('attention-facebook-pending').count()).toBe(0)
  })

  it('with autopilot on, the next export goes to Facebook by itself', async () => {
    await page.getByTestId('publish-nav-home').click()
    await page.getByTestId('toggle-autopilot').click()
    await expect.poll(() => page.getByTestId('toggle-autopilot').getAttribute('aria-checked')).toBe('true')
    await shot('automation')
    await exportParts(10, 3)
    await expect
      .poll(async () => (await states()).filter((v) => v.state === 'SCHEDULED').length, { timeout: 90_000 })
      .toBe(5)
  }, 300_000)

  it('posts a due Instagram post by itself while background publishing runs', async () => {
    const [first] = (await call<{ items: Array<{ id: number; version: number }> }>('listVideos', {})).items
    await call('updateVideo', {
      id: first!.id,
      version: first!.version,
      patch: { instagram: { action: 'POST_NOW' } },
    })
    await expect
      .poll(async () => (await states()).some((v) => v.instagram?.state === 'PUBLISHED'), {
        timeout: 120_000,
      })
      .toBe(true)
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('publish-video-row').first().hover()
    await shot('library-row-actions')
    expect(errors).toEqual([])
  }, 180_000)
})

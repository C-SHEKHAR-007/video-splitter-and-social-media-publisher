import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { QueueState } from '@shared/export'
import { fixture } from '../engine/helpers'
import { importVideo, launchApp, type AppHandle } from './app'

// Instagram on its own (no Facebook Page), through the UI, on mock Meta and mock S3 storage:
// direct login set-up → storage set-up and test → log in → a part posted through a temporary link.
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `direct-${name}.png`) })
}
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
  await call('updateSettings', { values: { WORKER_INTERVAL_SECONDS: '5', MIN_UPLOAD_GAP_SECONDS: '0' } })
})
afterAll(async () => {
  await h?.close()
})

describe('Instagram with its own login, no Facebook (mock Meta + mock storage)', () => {
  it('sets up the direct login and the video storage, and tests the storage', async () => {
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-instagram').click()
    // No Page connected: the direct login is the way offered.
    await expect.poll(() => page.getByTestId('ig-way-direct').getAttribute('aria-pressed')).toBe('true')
    await page.getByTestId('ig-app-id').fill('2222')
    await page.getByTestId('ig-app-secret').fill('instagram-secret')
    await page.getByTestId('ig-app-save').click()
    await expect.poll(() => page.getByTestId('ig-direct-login-start').isEnabled()).toBe(true)

    await page.getByTestId('storage-endpoint').fill('https://mock-storage.test')
    await page.getByTestId('storage-bucket').fill('reels')
    await page.getByTestId('storage-accessKeyId').fill('AKIDEXAMPLE')
    await page.getByTestId('storage-secretAccessKey').fill('storage-secret')
    await page.getByTestId('storage-save').click()
    await page.getByTestId('ig-storage').filter({ hasText: 'ready' }).waitFor()
    await page.getByTestId('storage-test').click()
    await page.getByTestId('storage-result').filter({ hasText: 'Works' }).waitFor({ timeout: 15_000 })
    await shot('setup')
  })

  it('logs in to Instagram directly', async () => {
    await page.getByTestId('ig-direct-login-start').click()
    await page
      .getByTestId('instagram-card')
      .filter({ hasText: 'direct Instagram login' })
      .waitFor({ timeout: 20_000 })
    expect(await page.getByTestId('instagram-card').textContent()).toContain('mock.reels')
    await shot('connected')
  })

  it('exports a part to Instagram only, and it goes live by itself through the storage', async () => {
    await page.getByTestId('mode-studio').click()
    await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
    await page.getByTestId('preset-fb-ig-reel').click()
    await page.getByTestId('auto-split-button').click()
    await page.getByTestId('auto-split-seconds').fill('15')
    await page.getByTestId('auto-split-apply').click()
    await expect.poll(() => page.getByTestId('part-card').count()).toBe(2)
    await page.keyboard.press('Control+e')
    await page.getByTestId('after-export-enabled').check()
    await page.getByTestId('checks-ok').waitFor({ timeout: 30_000 })
    const before = (await queue()).batchId
    await page.getByTestId('export-part-check').nth(1).uncheck()
    await page.getByTestId('export-start').click()
    await expect
      .poll(
        async () => {
          const q = await queue()
          return q.batchId !== before && !q.running
        },
        { timeout: 120_000 },
      )
      .toBe(true)
    await page.getByRole('button', { name: 'Close export' }).click()

    // In the video panel: Facebook off, Instagram now.
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('publish-video-row').first().click()
    await page.getByTestId('video-panel').waitFor()
    await page.getByTestId('post-on-facebook').click()
    await expect.poll(() => page.getByTestId('post-on-facebook').getAttribute('aria-checked')).toBe('false')
    await page.getByTestId('ig-action').selectOption('POST_NOW')
    await shot('video-panel')
    await page.getByRole('button', { name: 'Save' }).click()
    await page.keyboard.press('Escape')

    await expect
      .poll(
        async () =>
          (
            await call<{ items: Array<{ state: string; instagram: { state: string } | null }> }>(
              'listVideos',
              {},
            )
          ).items[0],
        { timeout: 120_000 },
      )
      .toMatchObject({ state: 'SKIPPED', instagram: { state: 'PUBLISHED' } })
    expect(errors).toEqual([])
  }, 300_000)
})

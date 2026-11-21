import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixture } from '../engine/helpers'
import { importVideo, launchApp, stubOpenDialog, type AppHandle } from './app'

// 0.6.1: nothing gets lost or misleads. Each test reproduces a trap that used to bite (mock Meta).
let h: AppHandle
let page: Page
const errors: string[] = []

interface Video {
  id: number
  filename: string
  caption: string | null
  hashtags: string[]
  action: string | null
  scheduledAt: string | null
}
const call = <T>(method: string, params: unknown = {}) =>
  page.evaluate(
    ([m, p]) =>
      (
        window as unknown as { reel: { publishing: { call: (m: string, p: unknown) => Promise<unknown> } } }
      ).reel.publishing.call(m as string, p) as Promise<unknown>,
    [method, params] as const,
  ) as Promise<T>
const videos = async () =>
  (await call<{ items: Video[] }>('listVideos', {})).items.sort((a, b) =>
    a.filename.localeCompare(b.filename),
  )

beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' } })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
  await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
}, 60_000)
afterAll(async () => {
  await h?.close()
})

describe('Studio', () => {
  it('the Facebook + Instagram Reel preset shows the safe area', async () => {
    expect(await page.getByTestId('safe-area').count()).toBe(0)
    await page.getByTestId('preset-fb-ig-reel').click()
    await page.getByTestId('safe-area').waitFor()
  })

  it('clicking the timeline keeps the layer being styled selected', async () => {
    await page.getByRole('button', { name: 'Text', exact: true }).click()
    const row = page.getByTestId('layer-row').first()
    await expect.poll(() => row.getAttribute('data-selected')).toBe('true')
    const track = page.getByTestId('timeline-track')
    const box = (await track.boundingBox())!
    await page.mouse.click(box.x + box.width * 0.5, box.y + 20)
    await page.waitForTimeout(300)
    expect(await row.getAttribute('data-selected')).toBe('true')
  })

  it('with the export drawer open, Delete and S do nothing behind it; Escape closes it', async () => {
    await page.keyboard.press('Control+e')
    await page.getByTestId('export-drawer').waitFor()
    await page.keyboard.press('Delete')
    await page.keyboard.press('s')
    await page.keyboard.press('Escape')
    await page.getByTestId('export-drawer').waitFor({ state: 'detached' })
    expect(await page.getByTestId('layer-row').count()).toBe(1)
    expect(await page.getByTestId('part-card').count()).toBe(0) // no split was added
  })
})

describe('Publish', () => {
  it('adds two videos to publishing', async () => {
    const dir = join(h.home, 'videos')
    mkdirSync(dir, { recursive: true })
    const files = ['Story_part_1.mp4', 'Story_part_2.mp4'].map((n, i) => {
      const f = join(dir, n)
      copyFileSync(fixture(i ? 'p720_25.mp4' : 'noaudio_1080p30.mp4'), f)
      return f
    })
    await h.app.evaluate(({ dialog }, paths) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: paths,
      })) as unknown as typeof dialog.showOpenDialog
    }, files)
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('add-videos').click()
    await page.getByTestId('confirm-ok').click()
    await page.getByTestId('job-panel').filter({ hasText: 'Added' }).waitFor({ timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect.poll(async () => (await videos()).length).toBe(2)
    await stubOpenDialog(h.app, fixture('burned_1080p2997.mp4'))
  }, 90_000)

  it('the video panel keeps a caption being typed when the video changes in the background', async () => {
    const [first] = await videos()
    await page.getByTestId('publish-video-row').filter({ hasText: 'Story_part_1' }).click()
    await page.getByTestId('video-panel').waitFor()
    await page.getByTestId('caption-input').fill('A long caption being typed')
    // Something else changes the same video meanwhile.
    await call('bulkUpdate', { ids: [first!.id], patch: { hashtags: ['background'] } })
    await page.getByTestId('video-merged').waitFor({ timeout: 10_000 })
    expect(await page.getByTestId('caption-input').inputValue()).toBe('A long caption being typed')

    // Closing asks first; Cancel keeps the panel and the text.
    await page.keyboard.press('Escape')
    await page.getByTestId('confirm-dialog').filter({ hasText: 'Discard your changes?' }).waitFor()
    await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Cancel' }).click()
    expect(await page.getByTestId('caption-input').inputValue()).toBe('A long caption being typed')

    await page.getByTestId('video-save').click()
    await expect.poll(async () => (await videos())[0]!.caption).toBe('A long caption being typed')
    // The background change survived the save.
    expect((await videos())[0]!.hashtags).toEqual(['background'])
    await page.keyboard.press('Escape')
    await page.getByTestId('video-panel').waitFor({ state: 'detached' })
  })

  it('Settings keep a field being edited when settings change elsewhere', async () => {
    await page.getByTestId('publish-nav-settings').click()
    await page.getByTestId('setting-REEL_SLOTS').fill('10:00,21:00')
    await call('updateSettings', { values: { MIN_UPLOAD_GAP_SECONDS: '60' } })
    await expect.poll(() => page.getByTestId('setting-MIN_UPLOAD_GAP_SECONDS').inputValue()).toBe('60')
    expect(await page.getByTestId('setting-REEL_SLOTS').inputValue()).toBe('10:00,21:00')
  })

  it('Clear times asks first; Cancel changes nothing', async () => {
    const at = new Date(Date.now() + 3 * 86_400_000).toISOString()
    await call('bulkUpdate', {
      ids: (await videos()).map((v) => v.id),
      patch: { action: 'SCHEDULE', scheduledAt: at },
    })
    await page.getByTestId('publish-nav-queue').click()
    await page.getByTestId('publish-video-row').first().waitFor()
    await page.getByRole('checkbox', { name: 'Select all' }).first().check()
    await page.getByTestId('bulk-clear-times').click()
    await page
      .getByTestId('confirm-dialog')
      .filter({ hasText: 'Clear the Facebook times of 2 video(s)?' })
      .waitFor()
    await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Cancel' }).click()
    expect((await videos()).map((v) => v.action)).toEqual(['SCHEDULE', 'SCHEDULE'])
  })

  it('warns when posts are timed in another timezone than the computer’s, and fixes it in one click', async () => {
    await call('updateSettings', { values: { TIMEZONE: 'Pacific/Kiritimati' } })
    await page.getByTestId('publish-nav-home').click()
    const item = page.getByTestId('attention-timezone')
    await item.waitFor({ timeout: 15_000 })
    expect(await item.textContent()).toContain('Pacific/Kiritimati')
    await item.getByTestId('use-system-timezone').click()
    await item.waitFor({ state: 'detached', timeout: 15_000 })
    expect(errors).toEqual([])
  })
})

import { copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixture } from '../engine/helpers'
import { launchApp, type AppHandle } from './app'

// 0.6.2 quick wins in Publish (mock Meta): Undo in messages, attention items that act, episode
// names, the video panel's episode arrows / Ctrl+S / next free slot, and the Calendar.
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `quick-${name}.png`) })
}

interface Video {
  id: number
  filename: string
  caption: string | null
  action: string | null
  scheduledAt: string | null
  instagram: { action: string | null; scheduledAt: string | null } | null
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
const byName = async (n: string) => (await videos()).find((v) => v.filename === n)!

let lonely = ''

beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' } })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
  const tz = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  await call('updateSettings', { values: { TIMEZONE: tz } })
  const dir = join(h.home, 'videos')
  mkdirSync(dir, { recursive: true })
  const sources = ['noaudio_1080p30.mp4', 'p720_25.mp4', 'sd_4x3.mp4', 'bars_1080p30.mp4']
  const names = ['Story_part_1.mp4', 'Story_part_2.mp4', 'Story_part_3.mp4', 'holiday.mp4']
  const files = names.map((n, i) => {
    const f = join(dir, n)
    copyFileSync(fixture(sources[i]!), f)
    return f
  })
  lonely = files[3]!
  await h.app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: paths,
    })) as unknown as typeof dialog.showOpenDialog
  }, files)
}, 60_000)
afterAll(async () => {
  await h?.close()
})

describe('Quick wins', () => {
  it('sets up: videos added without copying, Facebook and Instagram connected', async () => {
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('add-videos').click()
    // "Keep in place" (no copy): the file can then go missing.
    await page.getByTestId('confirm-alt').click()
    await page.getByTestId('job-panel').filter({ hasText: 'Added' }).waitFor({ timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect.poll(async () => (await videos()).length).toBe(4)
    await page.getByTestId('publish-nav-facebook').click()
    await page.getByTestId('connect-facebook').click()
    await page.getByTestId('facebook-card').filter({ hasText: 'Mock Page' }).waitFor({ timeout: 20_000 })
    await page.getByTestId('publish-nav-instagram').click()
    await page.getByTestId('link-instagram-page').click()
    await page.getByTestId('instagram-auto-schedule').waitFor({ timeout: 15_000 })
  }, 120_000)

  it('Clear times can be undone from the message', async () => {
    const at = new Date(Date.now() + 2 * 86_400_000)
    at.setMinutes(0, 0, 0)
    const ids = (await videos()).filter((v) => v.filename.startsWith('Story')).map((v) => v.id)
    await call('bulkUpdate', { ids, patch: { action: 'SCHEDULE', scheduledAt: at.toISOString() } })
    await page.getByTestId('publish-nav-queue').click()
    await page.getByTestId('publish-video-row').first().waitFor()
    await page.getByRole('checkbox', { name: 'Select all' }).first().check()
    await page.getByTestId('bulk-clear-times').click()
    await page.getByTestId('confirm-ok').click()
    await page.getByTestId('toast').filter({ hasText: 'Cleared the time' }).waitFor()
    expect((await byName('Story_part_1.mp4')).action).toBeNull()
    await page.getByTestId('toast-action').click()
    await expect.poll(async () => (await byName('Story_part_1.mp4')).scheduledAt).toBe(at.toISOString())
    expect((await byName('Story_part_2.mp4')).action).toBe('SCHEDULE')
  })

  it('a missing file: Home’s Show opens the Queue with just that video, selected', async () => {
    rmSync(lonely)
    await page.getByTestId('publish-nav-home').click()
    const item = page.getByTestId('attention-missing-files')
    await item.waitFor({ timeout: 15_000 })
    await item.getByTestId('attention-show').click()
    await page.getByTestId('queue-focus').waitFor()
    await expect.poll(() => page.getByTestId('publish-video-row').count()).toBe(1)
    expect(await page.getByTestId('publish-video-row').textContent()).toContain('holiday')
    await shot('focus')
    await page.getByTestId('queue-focus-clear').click()
    await page.getByTestId('queue-focus').waitFor({ state: 'detached' })
  })

  it('Home’s next posts name the episode', async () => {
    await page.getByTestId('publish-nav-home').click()
    await expect
      .poll(() => page.getByTestId('next-label').allTextContents(), { timeout: 15_000 })
      .toContain('Story · Ep 1')
  })

  it('the video panel steps through the episodes, saves with Ctrl+S', async () => {
    await page.getByTestId('next-label').filter({ hasText: 'Story · Ep 1' }).first().click()
    await page.getByTestId('video-panel').waitFor()
    await expect.poll(() => page.getByTestId('video-title').textContent()).toContain('Story · Ep 1')
    expect(await page.getByTestId('video-prev').isDisabled()).toBe(true)
    await page.getByTestId('video-next').click()
    await expect.poll(() => page.getByTestId('video-title').textContent()).toContain('Story · Ep 2')
    await page.keyboard.press('Alt+ArrowRight')
    await expect.poll(() => page.getByTestId('video-title').textContent()).toContain('Story · Ep 3')
    await page.keyboard.press('Alt+ArrowLeft')
    await expect.poll(() => page.getByTestId('video-title').textContent()).toContain('Story · Ep 2')

    await page.getByTestId('caption-input').fill('Episode two')
    await page.keyboard.press('Control+s')
    await expect.poll(async () => (await byName('Story_part_2.mp4')).caption).toBe('Episode two')
    await shot('panel')
  })

  it('switching Instagram on takes the Facebook time, so both go out together', async () => {
    const fb = (await byName('Story_part_2.mp4')).scheduledAt
    await page.getByTestId('post-on-instagram').click()
    await page.getByTestId('video-save').click()
    await expect.poll(async () => (await byName('Story_part_2.mp4')).instagram?.scheduledAt).toBe(fb)
    await page.keyboard.press('Escape')
    await page.getByTestId('video-panel').waitFor({ state: 'detached' })
  })

  it('the Calendar shows one entry for both platforms, filters, and colours by series', async () => {
    await page.getByTestId('publish-nav-calendar').click()
    const both = page.getByTestId('calendar-entry').filter({ hasText: 'Story · Ep 2' })
    // Planned two days ahead: that may be next month.
    const day = new Date(Date.now() + 2 * 86_400_000)
    if (day.getMonth() !== new Date().getMonth())
      await page.getByTestId('publish-calendar').getByRole('button', { name: 'Next', exact: true }).click()
    await expect.poll(() => both.count()).toBe(1)
    expect(await both.getAttribute('data-platforms')).toBe('facebook,instagram')
    await shot('calendar')
    await page.getByTestId('calendar-platform').selectOption('instagram')
    await expect.poll(() => page.getByTestId('calendar-entry').count()).toBe(1)
    expect(await page.getByTestId('calendar-entry').getAttribute('data-platforms')).toBe('instagram')
    await page.getByTestId('calendar-platform').selectOption('all')
    await page.getByTestId('calendar-series').selectOption('Story')
    await expect.poll(() => page.getByTestId('calendar-entry').count()).toBe(3)
    expect(errors).toEqual([])
  })
})

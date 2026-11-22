import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchApp, stubSaveDialog, type AppHandle } from './app'

// 0.7.1 (mock Meta): notifications that help (a choice in Settings, "it's live" with Show, a click
// opening the right place) and analytics that make sense (access, sync, numbers, top posts, CSV).
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `notify-${name}.png`) })
}

interface Video {
  id: number
  filename: string
  instagram: { state: string } | null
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
  h = await launchApp({ env: { REEL_MOCK_META: '1' }, start: 'home' })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
  const tz = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  await call('updateSettings', { values: { TIMEZONE: tz } })
  const dir = join(h.home, 'videos')
  mkdirSync(dir, { recursive: true })
  const files = [1, 2].map((n) => {
    const f = join(dir, `Kismat_part_${n}.mp4`)
    execFileSync('ffmpeg', [
      ...['-hide_banner', '-loglevel', 'error', '-y'],
      ...['-f', 'lavfi', '-i', `testsrc2=s=540x960:r=30:d=${3 + n}`],
      ...['-f', 'lavfi', '-i', `sine=frequency=${300 + n * 50}:sample_rate=48000:duration=${3 + n}`],
      ...['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '40', '-pix_fmt', 'yuv420p'],
      ...['-c:a', 'aac', '-b:a', '64k', '-shortest', f],
    ])
    return f
  })
  await h.app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: paths,
    })) as unknown as typeof dialog.showOpenDialog
  }, files)
}, 120_000)
afterAll(async () => {
  await h?.close()
})

describe('Notifications', () => {
  it('sets up: two videos, Facebook and Instagram connected (no analytics access yet)', async () => {
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-facebook').click()
    await page.getByTestId('connect-facebook').click()
    await page.getByTestId('facebook-card').filter({ hasText: 'Mock Page' }).waitFor({ timeout: 20_000 })
    await page.getByTestId('publish-nav-instagram').click()
    await page.getByTestId('link-instagram-page').click()
    await page.getByTestId('instagram-auto-schedule').waitFor({ timeout: 15_000 })
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('add-videos').click()
    await page.getByTestId('confirm-ok').click()
    await page.getByTestId('job-panel').filter({ hasText: 'Added' }).waitFor({ timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect.poll(async () => (await videos()).length).toBe(2)
    await call('bulkUpdate', {
      ids: (await videos()).map((v) => v.id),
      patch: { caption: 'Kismat ki aankh' },
    })
  }, 120_000)

  it('Settings: every post as it goes live; the message has Show, which opens the video', async () => {
    await page.getByTestId('publish-nav-settings').click()
    await page.getByTestId('notify-each').check()
    await expect.poll(async () => (await call<{ posts: string }>('notifications', {})).posts).toBe('each')
    await shot('settings')
    const [first] = await videos()
    await call('bulkUpdate', { ids: [first!.id], patch: { instagram: { action: 'POST_NOW' } } })
    await expect
      .poll(async () => (await videos())[0]!.instagram?.state, { timeout: 150_000 })
      .toBe('PUBLISHED')
    // Grouped for 20 s, then one message.
    const toast = page.getByTestId('toast').filter({ hasText: 'Kismat · Ep 1 is live' })
    await toast.waitFor({ timeout: 45_000 })
    await toast.getByTestId('toast-action').click()
    await page.getByTestId('video-panel').waitFor()
    await page.keyboard.press('Escape')
    await page.getByTestId('video-panel').waitFor({ state: 'detached' })
  }, 240_000)

  it('a notification clicked opens the place it is about', async () => {
    await page.getByTestId('publish-nav-settings').click()
    await h.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.webContents.send('publishing:open', { screen: 'calendar' }),
    )
    await page.getByTestId('publish-calendar').waitFor()
  })
})

describe('Analytics', () => {
  it('asks for access, syncs, then shows numbers; a top post opens its video', async () => {
    await page.getByTestId('publish-nav-analytics').click()
    await page.getByTestId('analytics-access').filter({ hasText: 'need analytics access' }).waitFor()
    await page.getByTestId('analytics-grant').click()
    await page.getByTestId('analytics-access').filter({ hasText: 'first sync' }).waitFor({ timeout: 30_000 })
    await page.getByTestId('analytics-sync').click()
    await page.getByTestId('analytics-top-post').first().waitFor({ timeout: 60_000 })
    await expect.poll(() => page.getByTestId('analytics-access').count()).toBe(0)
    expect(await page.getByTestId('analytics-series').textContent()).toContain('Kismat')
    await shot('analytics')
    await page.getByTestId('analytics-top-post').first().click()
    await page.getByTestId('video-panel').waitFor()
    await page.keyboard.press('Escape')
  }, 120_000)

  it('exports the posts of the range as CSV', async () => {
    const file = join(h.home, 'analytics.csv')
    await stubSaveDialog(h.app, file)
    await page.getByTestId('analytics-csv').click()
    await page.getByTestId('toast').filter({ hasText: 'Saved 1 post' }).waitFor()
    await expect.poll(() => existsSync(file)).toBe(true)
    const lines = readFileSync(file, 'utf8').trim().split('\r\n')
    expect(lines[0]).toContain('Published,Platform,Episode,File,Views')
    expect(lines[1]).toMatch(/,Instagram,Kismat · Ep 1,Kismat_part_1\.mp4,\d+,\d+,\d+,/)
    expect(errors).toEqual([])
  })
})

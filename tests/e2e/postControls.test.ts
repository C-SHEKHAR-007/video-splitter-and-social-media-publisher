import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchApp, type AppHandle } from './app'

// Running the queues from the lists themselves (mock Meta): on the Instagram queue and Facebook's
// "planned, not sent" list, change a post's time, post it now, or skip it, without opening the video.
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `post-controls-${name}.png`) })
}

interface Summary {
  id: number
  filename: string
  action: string | null
  scheduledAt: string | null
  state: string
  durationS: number | null
  instagram: { action: string | null; scheduledAt: string | null; state: string } | null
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
  (await call<{ items: Summary[] }>('listVideos', {})).items.sort((a, b) =>
    a.filename.localeCompare(b.filename),
  )
const byName = async (n: number) => (await videos()).find((v) => v.filename.includes(`part_0${n}`))!

function makeVideo(path: string, tone: number): void {
  execFileSync('ffmpeg', [
    ...['-hide_banner', '-loglevel', 'error', '-y'],
    ...['-f', 'lavfi', '-i', 'testsrc2=s=540x960:r=24:d=12'],
    ...['-f', 'lavfi', '-i', `sine=frequency=${tone}:sample_rate=48000:duration=12`],
    ...['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '40', '-pix_fmt', 'yuv420p'],
    ...['-c:a', 'aac', '-b:a', '64k', '-shortest', path],
  ])
}

beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' } })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
  await call('updateSettings', { values: { WORKER_INTERVAL_SECONDS: '5', MIN_UPLOAD_GAP_SECONDS: '0' } })
  const dir = join(h.home, 'videos')
  mkdirSync(dir, { recursive: true })
  const files = [1, 2, 3, 4].map((n) => {
    const f = join(dir, `Chef_part_0${n}.mp4`)
    makeVideo(f, 300 + n * 90)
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

describe('Post controls in the lists', () => {
  it('adds the videos, connects Facebook and Instagram, and plans Instagram', async () => {
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('add-videos').click()
    await page.getByTestId('confirm-ok').click()
    await page.getByTestId('job-panel').filter({ hasText: 'Added' }).waitFor({ timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect
      .poll(async () => (await videos()).filter((v) => v.durationS !== null).length, { timeout: 60_000 })
      .toBe(4)
    // Facebook's lists show the caption: one per video, with its part in it.
    for (const v of await videos())
      await call('bulkUpdate', { ids: [v.id], patch: { caption: `${v.filename.replace('.mp4', '')} story` } })

    await page.getByTestId('publish-nav-facebook').click()
    await page.getByTestId('connect-facebook').click()
    await page.getByTestId('facebook-card').filter({ hasText: 'Mock Page' }).waitFor({ timeout: 20_000 })
    await page.getByTestId('publish-nav-instagram').click()
    await page.getByTestId('link-instagram-page').click()
    await page.getByTestId('instagram-auto-schedule').waitFor({ timeout: 15_000 })
    const plan = await call<{ rows: unknown[] }>('instagramSchedule', { apply: true })
    expect(plan.rows).toHaveLength(4)
    await expect.poll(() => page.getByTestId('ig-queue-item').count()).toBe(4)
  }, 120_000)

  it('moves an Instagram post by a day from its row', async () => {
    const before = (await byName(1)).instagram!.scheduledAt!
    const row = page.getByTestId('ig-queue-item').filter({ hasText: 'Chef_part_01' })
    await row.hover()
    await row.getByTestId('post-time').click()
    await page.getByTestId('post-time-picker').waitFor()
    await shot('picker')
    await page.getByTestId('post-time-picker').getByRole('button', { name: '+1 day' }).click()
    await page.getByTestId('post-time-save').click()
    await page.getByTestId('post-time-picker').waitFor({ state: 'detached' })
    await expect
      .poll(async () => Date.parse((await byName(1)).instagram!.scheduledAt!) - Date.parse(before))
      .toBe(86_400_000)
  })

  it('refuses a time in the past, and Escape backs out', async () => {
    const row = page.getByTestId('ig-queue-item').filter({ hasText: 'Chef_part_02' })
    await row.hover()
    await row.getByTestId('post-time').click()
    await page.getByTestId('post-time-input').fill('2020-01-01T10:00')
    await page.getByTestId('post-time-save').click()
    await page.getByTestId('post-time-picker').filter({ hasText: 'Pick a time in the future.' }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByTestId('post-time-picker').waitFor({ state: 'detached' })
  })

  it('skips an Instagram post from its row, keeping its place; a new time plans it again', async () => {
    const before = (await byName(2)).instagram!.scheduledAt
    const row = page.getByTestId('ig-queue-item').filter({ hasText: 'Chef_part_02' })
    await row.hover()
    await row.getByTestId('post-skip').click()
    await expect.poll(async () => (await byName(2)).instagram?.action).toBe('SKIP')
    expect((await byName(2)).instagram?.scheduledAt).toBe(before)
    await row.getByTestId('post-time').filter({ hasText: 'skipped · set a time' }).waitFor()
    expect(await row.getByTestId('post-skip').count()).toBe(0)
    await shot('skipped')

    // Undo: pick a time and it is planned again.
    await row.hover()
    await row.getByTestId('post-time').click()
    await page.getByTestId('post-time-save').click()
    await expect.poll(async () => (await byName(2)).instagram?.action).toBe('SCHEDULE')
    await expect.poll(async () => (await byName(2)).instagram?.state).toBe('READY')
  })

  it('posts one on Instagram now (after confirming), and it goes live', async () => {
    const row = page.getByTestId('ig-queue-item').filter({ hasText: 'Chef_part_03' })
    await row.hover()
    await row.getByTestId('post-now').click()
    await page.getByTestId('confirm-dialog').filter({ hasText: 'Post on Instagram now?' }).waitFor()
    await shot('post-now-confirm')
    await page.getByTestId('confirm-ok').click()
    await expect.poll(async () => (await byName(3)).instagram?.action).toBe('POST_NOW')
    await page.getByTestId('instagram-run').click()
    await expect.poll(async () => (await byName(3)).instagram?.state, { timeout: 60_000 }).toBe('PUBLISHED')
    // The others keep their times.
    expect((await byName(4)).instagram?.action).toBe('SCHEDULE')
  }, 90_000)

  it('on Facebook’s planned list: move, skip, and post now through the Send plan', async () => {
    // A whole minute: the time picker works in minutes.
    const at = new Date(Math.floor((Date.now() + 3 * 86_400_000) / 60_000) * 60_000).toISOString()
    const ids = (await videos()).map((v) => v.id)
    await call('bulkUpdate', { ids, patch: { action: 'SCHEDULE', scheduledAt: at } })
    await page.getByTestId('publish-nav-facebook').click()
    const list = page.getByTestId('fb-list-planned')
    await expect.poll(() => list.getByTestId('fb-post').count()).toBe(4)
    await shot('facebook-planned')

    const first = list.getByTestId('fb-post').filter({ hasText: 'Chef_part_01' })
    await first.hover()
    await first.getByTestId('post-time').click()
    await page.getByTestId('post-time-picker').getByRole('button', { name: '+1 hour' }).click()
    await page.getByTestId('post-time-save').click()
    await expect.poll(async () => Date.parse((await byName(1)).scheduledAt!) - Date.parse(at)).toBe(3_600_000)

    const second = list.getByTestId('fb-post').filter({ hasText: 'Chef_part_02' })
    await second.hover()
    await second.getByTestId('post-skip').click()
    await expect.poll(async () => (await byName(2)).action).toBe('SKIP')

    // Post now on Facebook opens the Send plan: nothing goes out until it is confirmed.
    const third = list.getByTestId('fb-post').filter({ hasText: 'Chef_part_04' })
    await third.hover()
    await third.getByTestId('post-now').click()
    await page.getByTestId('publish-plan').waitFor({ timeout: 15_000 })
    await page.getByTestId('publish-plan').filter({ hasText: 'Publish now' }).waitFor()
    await shot('facebook-send-plan')
    // Backing out leaves it exactly as it was: still at its time.
    await page.keyboard.press('Escape')
    await page.getByTestId('publish-plan').waitFor({ state: 'detached' })
    await page.waitForTimeout(500)
    expect(await byName(4)).toMatchObject({ action: 'SCHEDULE', scheduledAt: at, state: 'READY' })

    // Confirmed, it goes live.
    await third.hover()
    await third.getByTestId('post-now').click()
    await page.getByTestId('publish-confirm').click()
    await expect.poll(async () => (await byName(4)).state, { timeout: 60_000 }).toBe('PUBLISHED')
    await page.keyboard.press('Escape')
    expect(errors).toEqual([])
  }, 120_000)

  it('typing a whole date in the video panel keeps what is typed', async () => {
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('publish-video-row').filter({ hasText: 'Chef_part_01' }).click()
    const time = page.getByTestId('fb-time')
    await time.waitFor()
    // The year is the last date part in the app's language: two Tabs in, then digit by digit.
    await time.focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await page.keyboard.type('2031', { delay: 60 })
    expect(await time.inputValue()).toMatch(/^2031-/)
    // A time that has passed isn't saved.
    const before = (await byName(1)).scheduledAt
    await time.fill('2020-01-01T10:00')
    await page.getByTestId('video-save').click()
    await page.getByTestId('video-panel').filter({ hasText: 'Pick a Facebook time in the future.' }).waitFor()
    expect((await byName(1)).scheduledAt).toBe(before)
    await page.getByTestId('video-panel').getByRole('button', { name: 'Undo changes' }).click()
    await page.keyboard.press('Escape')
    expect(errors).toEqual([])
  })

  it('search opens what was typed, however fast Enter comes', async () => {
    // File names, which only videos match (“chef” alone also finds the series, listed first).
    await page.keyboard.press('Control+k')
    await page.getByTestId('search-input').fill('part_01')
    await page.getByTestId('search-video').first().waitFor()
    await page.getByTestId('search-input').fill('part_03')
    await page.keyboard.press('Enter')
    await page.getByTestId('video-title').filter({ hasText: 'Chef_part_03' }).waitFor()
    await page.keyboard.press('Escape')
    expect(errors).toEqual([])
  })
})

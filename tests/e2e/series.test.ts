import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchApp, type AppHandle } from './app'

// A series the way it really arrives: parts added from a folder, named …_part_N (mock Meta, nothing
// posted). Series groups them; caption all, schedule one a day, shift from an episode, rename.
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `series-${name}.png`) })
}

interface Video {
  id: number
  filename: string
  caption: string | null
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
const episode = async (n: number) =>
  (await call<{ items: Video[] }>('listVideos', {})).items.find(
    (v) => v.filename === `Kismat_ki_aankhe_part_${n}.mp4`,
  )!

const NAMES = [3, 1, 4, 2].map((n) => `Kismat_ki_aankhe_part_${n}.mp4`).concat('holiday.mp4')

beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' } })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
  // Times in the app's timezone are the computer's here, so 20:00 reads as 20:00.
  const tz = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  await call('updateSettings', { values: { TIMEZONE: tz } })
  const dir = join(h.home, 'videos')
  mkdirSync(dir, { recursive: true })
  const files = NAMES.map((name, i) => {
    const f = join(dir, name)
    execFileSync('ffmpeg', [
      ...['-hide_banner', '-loglevel', 'error', '-y'],
      ...['-f', 'lavfi', '-i', 'testsrc2=s=540x960:r=24:d=5'],
      ...['-f', 'lavfi', '-i', `sine=frequency=${300 + i * 80}:sample_rate=48000:duration=5`],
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

describe('Series', () => {
  it('groups the parts into one series, leaving other videos out', async () => {
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('add-videos').click()
    await page.getByTestId('confirm-ok').click()
    await page.getByTestId('job-panel').filter({ hasText: 'Added' }).waitFor({ timeout: 60_000 })
    await page.keyboard.press('Escape')
    await page.getByTestId('publish-nav-facebook').click()
    await page.getByTestId('connect-facebook').click()
    await page.getByTestId('facebook-card').filter({ hasText: 'Mock Page' }).waitFor({ timeout: 20_000 })

    await page.getByTestId('publish-nav-series').click()
    await expect.poll(() => page.getByTestId('series-card').count(), { timeout: 15_000 }).toBe(1)
    const card = page.getByTestId('series-card')
    expect(await card.textContent()).toContain('Kismat ki aankhe')
    expect(await card.textContent()).toContain('4 episodes')
    expect(await card.getByTestId('series-issues').textContent()).toContain('4 episodes have no caption')
    await shot('list')
  }, 120_000)

  it('captions every episode with its number, and keeps the caption for the series', async () => {
    await page.getByTestId('series-card').getByTestId('series-caption-open').click()
    await page.getByTestId('bulk-caption').fill('किस्मत की आँख 👁️ | Part: {part}')
    await page.getByTestId('bulk-number-preview').filter({ hasText: 'Part: 4' }).waitFor()
    await page.getByTestId('bulk-apply').click()
    await expect.poll(async () => (await episode(3)).caption).toBe('किस्मत की आँख 👁️ | Part: 3')
    expect((await episode(1)).caption).toBe('किस्मत की आँख 👁️ | Part: 1')
    // Opening it again starts from the series caption.
    await page.getByTestId('series-card').getByTestId('series-caption-open').click()
    expect(await page.getByTestId('bulk-caption').inputValue()).toBe('किस्मत की आँख 👁️ | Part: {part}')
    await page.keyboard.press('Escape')
  })

  it('schedules one a day at 20:00 in episode order', async () => {
    await page.getByTestId('series-card').getByTestId('series-schedule-open').click()
    expect(await page.getByTestId('series-time').inputValue()).toBe('20:00')
    await expect.poll(() => page.getByTestId('series-schedule-row').count()).toBe(4)
    expect(await page.getByTestId('series-schedule-row').first().textContent()).toContain('Ep 1')
    await shot('schedule')
    await page.getByTestId('series-schedule-apply').click()
    await page.getByTestId('series-schedule').waitFor({ state: 'detached' })
    const times = await Promise.all([1, 2, 3, 4].map(async (n) => new Date((await episode(n)).scheduledAt!)))
    expect(times.map((t) => t.getHours())).toEqual([20, 20, 20, 20])
    expect(
      times.map((t, i) => (i ? Math.round((t.getTime() - times[i - 1]!.getTime()) / 86_400_000) : 0)),
    ).toEqual([0, 1, 1, 1])
  })

  it('opens the series: episodes in order; shift from episode 3 moves 3 and 4 a day later', async () => {
    await page.getByTestId('series-card').getByTestId('series-open').click()
    await page.getByTestId('series-view').waitFor()
    await expect.poll(() => page.getByTestId('series-episode').count()).toBe(4)
    expect(await page.getByTestId('series-progress-facebook').textContent()).toContain('4 planned')
    await shot('view')
    const before = await Promise.all([1, 3, 4].map(async (n) => Date.parse((await episode(n)).scheduledAt!)))
    await page.getByTestId('series-shift-open').click()
    await page.getByTestId('shift-from').selectOption('3')
    await expect.poll(() => page.getByTestId('shift-apply').textContent()).toContain('Move 2 post(s)')
    await page.getByTestId('shift-apply').click()
    await page.getByTestId('shift-times').waitFor({ state: 'detached' })
    const after = await Promise.all([1, 3, 4].map(async (n) => Date.parse((await episode(n)).scheduledAt!)))
    expect(after.map((t, i) => t - before[i]!)).toEqual([0, 86_400_000, 86_400_000])
  })

  it('renames the series', async () => {
    await page.getByTestId('series-rename').click()
    await page.getByTestId('series-name').fill('Kismat Ki Aankh')
    await page.getByTestId('series-name').press('Enter')
    await expect
      .poll(() => page.getByTestId('series-view').locator('h1').first().textContent())
      .toBe('Kismat Ki Aankh')
    expect(errors).toEqual([])
  })
})

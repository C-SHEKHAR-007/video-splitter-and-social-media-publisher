import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchApp, type AppHandle } from './app'

// 0.7.4 episode covers (mock Meta): a cover frame per video in its panel (with a preview), and for many
// at once in Caption & platforms (the middle of each, or a time).
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']

interface Video {
  id: number
  filename: string
  durationS: number | null
  coverOffsetMs: number | null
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
  const dir = join(h.home, 'videos')
  mkdirSync(dir, { recursive: true })
  const files = [1, 2].map((n) => {
    const f = join(dir, `Kismat_part_${n}.mp4`)
    execFileSync('ffmpeg', [
      ...['-hide_banner', '-loglevel', 'error', '-y'],
      ...['-f', 'lavfi', '-i', `testsrc2=s=540x960:r=24:d=${4 + 2 * n}`],
      ...['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '40', '-pix_fmt', 'yuv420p', f],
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

describe('Covers', () => {
  it('sets up: two videos and Instagram linked', async () => {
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
  }, 120_000)

  it('the video panel: Middle picks the middle frame, shows it, and saves with the rest', async () => {
    await page.getByTestId('publish-video-row').filter({ hasText: 'Kismat_part_1' }).click()
    await page.getByTestId('cover-picker').filter({ hasText: 'Instagram chooses' }).waitFor()
    await page.getByTestId('cover-middle').click()
    await page.getByTestId('cover-picker').filter({ hasText: 'frame at 3.0 s' }).waitFor()
    await page.getByTestId('cover-picker').getByRole('img', { name: 'Cover' }).waitFor()
    if (shots) {
      mkdirSync(shots, { recursive: true })
      await page.screenshot({ path: join(shots, 'covers-panel.png') })
    }
    await page.keyboard.press('Control+s')
    await expect.poll(async () => (await videos())[0]!.coverOffsetMs).toBe(3000)
    await page.getByTestId('cover-auto').click()
    await page.keyboard.press('Control+s')
    await expect.poll(async () => (await videos())[0]!.coverOffsetMs).toBeNull()
    await page.keyboard.press('Escape')
    await page.getByTestId('video-panel').waitFor({ state: 'detached' })
  })

  it('Caption & platforms: the middle of each, or a time', async () => {
    await page.getByTestId('publish-nav-queue').click()
    await page.getByTestId('publish-video-row').first().waitFor()
    await page.getByRole('checkbox', { name: 'Select all' }).first().check()
    await page.getByRole('button', { name: 'Caption & platforms' }).click()
    await page.getByTestId('bulk-cover').selectOption('middle')
    await page.getByTestId('bulk-apply').click()
    await expect.poll(async () => (await videos()).map((v) => v.coverOffsetMs)).toEqual([3000, 4000])

    await page.getByRole('button', { name: 'Caption & platforms' }).click()
    await page.getByTestId('bulk-cover').selectOption('at')
    await page.getByTestId('bulk-cover-at').fill('1.5')
    await page.getByTestId('bulk-apply').click()
    await expect.poll(async () => (await videos()).map((v) => v.coverOffsetMs)).toEqual([1500, 1500])
    expect(errors).toEqual([])
  })
})

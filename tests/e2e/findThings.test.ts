import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { blurInputs, launchApp, type AppHandle } from './app'

// 0.7.2 (mock Meta): one search box (Ctrl+K or /), G-then-letter keys, ? for Publish's keys, readable
// jobs with filters and Run again, and Activity filtered across all of its history.
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `find-${name}.png`) })
}

interface Video {
  id: number
  filename: string
}
const call = <T>(method: string, params: unknown = {}) =>
  page.evaluate(
    ([m, p]) =>
      (
        window as unknown as { reel: { publishing: { call: (m: string, p: unknown) => Promise<unknown> } } }
      ).reel.publishing.call(m as string, p) as Promise<unknown>,
    [method, params] as const,
  ) as Promise<T>
const videos = async () => (await call<{ items: Video[] }>('listVideos', {})).items
const current = () =>
  page.locator('[data-testid^="publish-nav-"][aria-current="page"]').getAttribute('data-testid')

beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' }, start: 'home' })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
  const dir = join(h.home, 'videos')
  mkdirSync(dir, { recursive: true })
  const files = ['Kismat_part_1.mp4', 'Kismat_part_2.mp4', 'Kismat_part_3.mp4', 'holiday.mp4'].map((n, i) => {
    const f = join(dir, n)
    execFileSync('ffmpeg', [
      ...['-hide_banner', '-loglevel', 'error', '-y'],
      ...['-f', 'lavfi', '-i', `testsrc2=s=540x960:r=24:d=${2 + i}`],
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

describe('Search and keys', () => {
  it('sets up: four videos', async () => {
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('add-videos').click()
    await page.getByTestId('confirm-ok').click()
    await page.getByTestId('job-panel').filter({ hasText: 'Added' }).waitFor({ timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect.poll(async () => (await videos()).length).toBe(4)
    const holiday = (await videos()).find((v) => v.filename === 'holiday.mp4')!
    await call('bulkUpdate', { ids: [holiday.id], patch: { caption: 'Goa trip with family' } })
  }, 90_000)

  it('Ctrl+K finds an episode by series and number; Enter opens it', async () => {
    await blurInputs(page)
    await page.keyboard.press('Control+k')
    await page.getByTestId('search-palette').waitFor()
    await page.getByTestId('search-input').fill('kismat 2')
    await page.getByTestId('search-video').first().filter({ hasText: 'Kismat · Ep 2' }).waitFor()
    // Screens first; arrow down to the episode.
    const before = await page.getByTestId('search-screen').count()
    for (let i = 0; i < before + (await page.getByTestId('search-series').count()); i++)
      await page.keyboard.press('ArrowDown')
    await shot('palette')
    await page.keyboard.press('Enter')
    await page.getByTestId('video-panel').waitFor()
    await page.getByTestId('search-palette').waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')
    await page.getByTestId('video-panel').waitFor({ state: 'detached' })
  })

  it('/ searches captions and screens; a series opens on the Series screen', async () => {
    await blurInputs(page)
    await page.keyboard.press('/')
    await page.getByTestId('search-input').fill('goa')
    await page.getByTestId('search-video').filter({ hasText: 'holiday' }).waitFor()
    await page.getByTestId('search-input').fill('calendar')
    await page.getByTestId('search-screen').filter({ hasText: 'Calendar' }).click()
    await page.getByTestId('publish-calendar').waitFor()

    await page.keyboard.press('Control+k')
    await page.getByTestId('search-input').fill('kismat')
    await page.getByTestId('search-series').first().click()
    await expect.poll(current).toBe('publish-nav-series')
    await page.getByTestId('series-view').filter({ hasText: 'Kismat' }).waitFor()
  })

  it('G then a letter goes to a screen, but not while typing; ? lists the keys', async () => {
    await blurInputs(page)
    await page.keyboard.press('g')
    await page.keyboard.press('q')
    await expect.poll(current).toBe('publish-nav-queue')
    await page.keyboard.press('g')
    await page.keyboard.press('a')
    await expect.poll(current).toBe('publish-nav-analytics')

    await page.getByTestId('publish-nav-activity').click()
    await page.getByTestId('activity-search').focus()
    await page.keyboard.press('g')
    await page.keyboard.press('c')
    expect(await current()).toBe('publish-nav-activity')
    expect(await page.getByTestId('activity-search').inputValue()).toBe('gc')
    await page.getByTestId('activity-search').fill('')

    await blurInputs(page)
    await page.keyboard.press('?')
    await page.getByTestId('shortcuts').filter({ hasText: 'Go to (G, then…)' }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByTestId('shortcuts').waitFor({ state: 'detached' })
  })
})

describe('Jobs and Activity', () => {
  it('a job says which episodes; filters; Run again starts it anew', async () => {
    const ids = (await videos()).filter((v) => v.filename.startsWith('Kismat')).map((v) => v.id)
    const { jobId } = await call<{ jobId: string }>('validate', { ids })
    await page.getByTestId('publish-nav-jobs').click()
    const row = page.getByTestId('job-row').filter({ hasText: 'Validate videos: Kismat · Ep 1–3' })
    await row.waitFor()
    await page.getByRole('button', { name: 'Background', exact: true }).click()
    await expect.poll(() => row.count()).toBe(0)
    await page.getByRole('button', { name: 'Mine', exact: true }).click()
    await row.waitFor()
    await row.click()
    await page.getByTestId('job-rerun').click()
    await expect
      .poll(
        async () =>
          (await call<Array<{ id: string; title: string }>>('listJobs', {})).filter((j) =>
            j.title.startsWith('Validate videos'),
          ).length,
      )
      .toBe(2)
    expect(await page.getByTestId('job-panel').textContent()).toContain('Validate videos: Kismat · Ep 1–3')
    expect(jobId).toBeTruthy()
    await shot('jobs')
    await page.keyboard.press('Escape')
  })

  it('Activity: words search everything; problems only; clear', async () => {
    await page.getByTestId('publish-nav-activity').click()
    await page.getByTestId('activity-item').first().waitFor()
    await page.getByTestId('activity-search').fill('goa')
    await expect.poll(() => page.getByTestId('activity-item').count()).toBe(0)
    await page.getByTestId('activity-search').fill('added')
    await expect.poll(() => page.getByTestId('activity-item').count()).toBeGreaterThan(0)
    await page.getByTestId('activity-problems').check()
    await expect.poll(() => page.getByTestId('activity-item').count()).toBe(0)
    await page.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect.poll(() => page.getByTestId('activity-item').count()).toBeGreaterThan(0)
    expect(errors).toEqual([])
  })
})

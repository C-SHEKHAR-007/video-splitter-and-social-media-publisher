import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { QueueState } from '@shared/export'
import type { HistoryEvent } from '@shared/workspace'
import { fixture } from '../engine/helpers'
import { importVideo, launchApp, type AppHandle } from './app'

// The whole road from an edit to Facebook and Instagram, on a throwaway workspace with mock Meta
// (REEL_MOCK_META=1: nothing leaves the machine; no real Page is touched).
let h: AppHandle
const pageErrors: string[] = []
let page: Page
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `publish-${name}.png`) })
}
const projectDir = () => join(h.home, 'workspace', 'projects', 'burned_1080p2997')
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

beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' } })
  page = h.page
  page.on('pageerror', (err) => pageErrors.push(String(err.stack)))
  page.on('console', (m) => m.type() === 'error' && pageErrors.push(m.text()))
})
afterAll(async () => {
  await h?.close()
})

describe('publishing, end to end (mock Meta)', () => {
  it('exports three parts with “After export” and finds them in the Queue', async () => {
    await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
    await page.getByTestId('preset-fb-ig-reel').click()
    await page.getByTestId('auto-split-button').click()
    await page.getByTestId('auto-split-seconds').fill('10')
    await page.getByTestId('auto-split-apply').click()
    await expect.poll(() => page.getByTestId('part-card').count()).toBe(3)

    await page.keyboard.press('Control+e')
    await page.getByTestId('after-export-enabled').check()
    await page.getByTestId('after-export-caption').fill('Part {part}/{total} — {name} #test')
    await shot('after-export')
    await page.getByTestId('checks-ok').waitFor({ timeout: 30_000 })
    await page.getByTestId('export-start').click()
    // Every part done: "not running" alone is also true before the export has started.
    await expect
      .poll(
        async () => {
          const q = await queue()
          return !q.running && q.jobs.length === 3
        },
        { timeout: 180_000 },
      )
      .toBe(true)
    expect((await queue()).jobs.every((j) => j.status === 'done')).toBe(true)
    await page.getByRole('button', { name: 'Close export' }).click()

    await expect
      .poll(async () => (await call<{ total: number }>('listVideos', {})).total, { timeout: 30_000 })
      .toBe(3)
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-queue').click()
    await expect.poll(() => page.getByTestId('publish-video-row').count(), { timeout: 15_000 }).toBe(3)
    await shot('queue')
    const v = (
      await call<{ items: Array<{ caption: string; action: string; instagram: { action: string } | null }> }>(
        'listVideos',
        {},
      )
    ).items
    expect(v.map((x) => x.caption).sort()).toEqual([
      'Part 1/3 — burned_1080p2997 #test',
      'Part 2/3 — burned_1080p2997 #test',
      'Part 3/3 — burned_1080p2997 #test',
    ])
    expect(v.every((x) => x.action === 'SCHEDULE' && x.instagram?.action === 'SCHEDULE')).toBe(true)
  })

  it('connects with Facebook and Instagram (mock) from Accounts', async () => {
    // Facebook and Instagram connect separately, each on its own screen.
    await page.getByTestId('publish-nav-facebook').click()
    await page.getByTestId('connect-facebook').click()
    await page.getByTestId('facebook-card').filter({ hasText: 'Mock Page' }).waitFor({ timeout: 20_000 })
    await page.getByTestId('publish-nav-instagram').click()
    await page.getByTestId('link-instagram-page').click()
    await page.getByTestId('instagram-card').filter({ hasText: 'mock.reels' }).waitFor({ timeout: 15_000 })
    await shot('accounts')
  })

  it('publishes through the plan, live, and records it in the project history', async () => {
    // Mock Meta answers at once; the real gap between uploads (anti-spam) would only slow the test down.
    await call('updateSettings', { values: { MIN_UPLOAD_GAP_SECONDS: '0' } })
    await page.getByTestId('publish-nav-queue').click()
    await page.getByTestId('open-publish-plan').click()
    await page
      .getByTestId('publish-plan')
      .filter({ hasText: 'Schedule on Facebook' })
      .waitFor({ timeout: 15_000 })
    await shot('plan')
    await page.getByTestId('publish-confirm').click()
    await page.getByTestId('job-panel').waitFor()
    await page
      .getByTestId('job-panel')
      .filter({ hasText: 'succeeded' })
      .waitFor({ timeout: 60_000 })
      .catch(async (err: unknown) => {
        await shot('job-failed')
        throw new Error(`${String(err)}\nERRORS ${JSON.stringify(pageErrors)}`)
      })
    await shot('job')
    await page.keyboard.press('Escape')

    const items = (await call<{ items: Array<{ state: string }> }>('listVideos', {})).items
    expect(items.map((i) => i.state)).toEqual(['SCHEDULED', 'SCHEDULED', 'SCHEDULED'])

    await expect
      .poll(() => {
        const file = join(projectDir(), 'history.json')
        if (!existsSync(file)) return []
        return (JSON.parse(readFileSync(file, 'utf8')) as HistoryEvent[]).map((e) => e.type)
      })
      .toEqual(expect.arrayContaining(['publish-queued', 'publish-scheduled']))
  })

  it('posts a part on Instagram right away', async () => {
    const [first] = (await call<{ items: Array<{ id: number; version: number }> }>('listVideos', {})).items
    await call('updateVideo', {
      id: first!.id,
      version: first!.version,
      patch: { instagram: { action: 'POST_NOW' } },
    })
    for (let i = 0; i < 2; i++) {
      const { jobId } = await call<{ jobId: string }>('instagramRunCycle', {})
      await expect
        .poll(async () => (await call<{ status: string }>('getJob', { id: jobId })).status, {
          timeout: 60_000,
        })
        .toBe('succeeded')
    }
    const status = await call<{ counts: Record<string, number> }>('instagramStatus', {})
    expect(status.counts.PUBLISHED).toBe(1)
    await page.getByTestId('publish-nav-instagram').click()
    await shot('instagram')
    await expect
      .poll(() => {
        const file = join(projectDir(), 'history.json')
        return (JSON.parse(readFileSync(file, 'utf8')) as HistoryEvent[]).some(
          (e) => e.type === 'published-instagram',
        )
      })
      .toBe(true)
  })

  it('shows every Publish screen without errors', async () => {
    for (const screen of ['home', 'library', 'calendar', 'jobs', 'activity', 'analytics', 'settings']) {
      await page.getByTestId(`publish-nav-${screen}`).click()
      await page.getByTestId(`publish-${screen}`).waitFor()
      expect(await page.getByRole('alert').count()).toBe(0)
      await shot(screen)
    }
    await page.getByTestId('publish-nav-home').click()
    await page.getByTestId('home-stats').filter({ hasText: '3' }).waitFor({ timeout: 15_000 })
  })

  it('opens a video and shows its Facebook and Instagram cards', async () => {
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('publish-video-row').first().click()
    await page.getByTestId('video-panel').waitFor()
    await page.getByTestId('video-panel').filter({ hasText: 'Facebook' }).waitFor({ timeout: 15_000 })
    await shot('video')
    await page.keyboard.press('Escape')
  })

  it('goes back to Studio with the project intact and publishing badges on the parts', async () => {
    await page.getByTestId('mode-studio').click()
    await expect.poll(() => page.getByTestId('part-card').count(), { timeout: 10_000 }).toBe(3)
    await expect.poll(() => page.getByTestId('part-publishing').count(), { timeout: 10_000 }).toBe(3)
    await shot('studio-badges')
    expect(readdirSync(join(projectDir(), 'exports'))).toHaveLength(1)
  })
})

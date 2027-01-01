import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixture } from '../engine/helpers'
import { blurInputs, launchApp, stubOpenDialog, type AppHandle } from './app'

// The app's front door, from a fresh install: it opens on Home, which shows what's there and leads
// into Studio and Publish.
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `home-${name}.png`) })
}

beforeAll(async () => {
  h = await launchApp({ start: 'home', env: { REEL_MOCK_META: '1' } })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
})
afterAll(async () => {
  await h?.close()
})

describe('Home', () => {
  it('is where the app opens, with friendly empty states', async () => {
    await page.getByTestId('home').waitFor()
    expect(await page.getByTestId('mode-home').getAttribute('aria-selected')).toBe('true')
    await expect.poll(() => page.getByTestId('home-projects').textContent()).toContain('No projects yet')
    expect(await page.getByTestId('home-next').textContent()).toContain('Nothing scheduled yet')
    // A greeting for whoever uses it: no name.
    await expect
      .poll(() => page.getByTestId('home').textContent())
      .toMatch(/(Good (morning|afternoon|evening)|Working late)\s*Turn one video/)
    await page.waitForTimeout(800)
    await shot('empty')
  })

  it('starts from a video: it lands in Studio as a new project', async () => {
    await stubOpenDialog(h.app, fixture('burned_1080p2997.mp4'))
    await page.getByTestId('home-start').click()
    await expect.poll(() => page.getByTestId('studio').isVisible(), { timeout: 30_000 }).toBe(true)
    await page.getByTestId('source-frames').filter({ hasText: '899' }).waitFor({ timeout: 30_000 })
  })

  it('lists the project on Home and opens it from there', async () => {
    await page.keyboard.press('Control+1')
    await page.getByTestId('home').waitFor()
    await expect.poll(() => page.getByTestId('home-project').count(), { timeout: 15_000 }).toBe(1)
    expect(await page.getByTestId('home-project').textContent()).toContain('burned_1080p2997')
    await expect.poll(() => page.getByTestId('home-kpis').textContent()).toMatch(/1\s*Projects/)
    await shot('one-project')
    await page.getByTestId('home-project').click()
    await expect.poll(() => page.getByTestId('studio').isVisible(), { timeout: 30_000 }).toBe(true)
  })

  it('starting from another video with a project open makes a second project, leaving the first alone', async () => {
    // The open project gets a split (two parts).
    await page.getByTestId('source-frames').filter({ hasText: '899' }).waitFor({ timeout: 30_000 })
    // Reopened from Home: seek keys only move the playhead once the video has loaded.
    await page.waitForFunction(
      () => (document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')?.readyState ?? 0) >= 2,
    )
    await blurInputs(page)
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.press('s')
    await expect.poll(() => page.getByTestId('part-card').count()).toBe(2)

    await page.keyboard.press('Control+1')
    await stubOpenDialog(h.app, fixture('p720_25.mp4'))
    await page.getByTestId('home-start').click()
    await expect.poll(() => page.getByTestId('studio').isVisible(), { timeout: 30_000 }).toBe(true)
    await expect
      .poll(() => page.getByTestId('source-frames').textContent(), { timeout: 30_000 })
      .not.toContain('899')
    // A new project: one part, no splits (cards appear from two parts).
    await page.getByTestId('part-list').filter({ hasText: 'Press S' }).waitFor({ timeout: 15_000 })

    await page.keyboard.press('Control+1')
    await expect.poll(() => page.getByTestId('home-project').count(), { timeout: 15_000 }).toBe(2)
    await page.getByTestId('home-project').filter({ hasText: 'burned_1080p2997' }).click()
    await page.getByTestId('source-frames').filter({ hasText: '899' }).waitFor({ timeout: 30_000 })
    await expect.poll(() => page.getByTestId('part-card').count(), { timeout: 15_000 }).toBe(2)
  })

  it('leads into Publish, and a reload stays there', async () => {
    await page.getByTestId('mode-home').click()
    await page.getByTestId('home-go-publish').click()
    await page.getByTestId('publish-app').waitFor()
    // A reload comes back to the same tab (only a new window opens on Home).
    await page.reload()
    await page.getByTestId('publish-app').waitFor()
    expect(errors).toEqual([])
  })
})

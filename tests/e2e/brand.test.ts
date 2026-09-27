import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixture } from '../engine/helpers'
import { launchApp, screenshotDir, stubOpenDialog, type AppHandle } from './app'

const ROOT = resolve(__dirname, '..', '..')
const VERSION = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version
let h: AppHandle
let page: Page

beforeAll(async () => {
  h = await launchApp()
  page = h.page
})
afterAll(() => h?.close())

describe('brand artwork', () => {
  it('shows the welcome screen with the logo until a video is chosen', async () => {
    await page.getByTestId('welcome').waitFor()
    const logoLoaded = await page
      .getByTestId('welcome')
      .locator('img')
      .evaluate((img) => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth === 560)
    expect(logoLoaded).toBe(true)
    const brandIcon = await page
      .getByTestId('brand')
      .locator('img')
      .evaluate((img) => (img as HTMLImageElement).naturalWidth)
    expect(brandIcon).toBe(96)
    const dir = screenshotDir()
    if (dir) await page.screenshot({ path: join(dir, 'brand-welcome.png') })

    await stubOpenDialog(h.app, fixture('burned_1080p2997.mp4'))
    await page.getByTestId('welcome-import').click()
    await page.getByTestId('source-frames').filter({ hasText: '899' }).waitFor({ timeout: 15_000 })
    expect(await page.getByTestId('welcome').count()).toBe(0)
    if (dir) await page.screenshot({ path: join(dir, 'brand-editor.png') })
  })

  it('opens About from the brand mark, with the real version', async () => {
    await page.getByTestId('brand').click()
    await expect.poll(() => page.getByTestId('about-version').textContent()).toBe(`Reel Studio v${VERSION}`)
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByTestId('about-dialog').count()).toBe(0)
  })

  it('bundles the icon for the window (the main process references the built asset)', () => {
    const chunks = readdirSync(join(ROOT, 'out/main/chunks'))
    const icon = chunks.find((f) => /^256x256-.*\.png$/.test(f))
    expect(icon).toBeDefined()
    expect(readFileSync(join(ROOT, 'out/main/index.js'), 'utf8')).toContain(icon!)
  })
})

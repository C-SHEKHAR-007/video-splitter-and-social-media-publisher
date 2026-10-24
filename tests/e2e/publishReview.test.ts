import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchApp, type AppHandle } from './app'

// The Publish tab the way it is really used: a batch of long-titled, 3-minute vertical videos added in
// the Library (no captions yet), then every screen and dialog. Checks what a person would trip over:
// cut-off text with no tooltip, overflow, page errors. REEL_SCREENSHOT_DIR saves each step.
let h: AppHandle
let page: Page
const errors: string[] = []
const problems: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']

const TITLE = '🍳Time‑Travel Chef Builds Her Poor Family’s Fortune'

/** Distinct content per file (the library recognises identical files as duplicates). */
function makeVideo(path: string, seconds: number, tone: number): void {
  execFileSync('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=s=540x960:r=24:d=${seconds}`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=${tone}:sample_rate=48000:duration=${seconds}`,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '40',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '64k',
    '-shortest',
    path,
  ])
}

/** Text cut off with an ellipsis must say what it hides (a title on it or a close parent). */
async function audit(name: string): Promise<void> {
  await page.waitForTimeout(400)
  const found = await page.evaluate(() => {
    const out: string[] = []
    const doc = document.documentElement
    if (doc.scrollWidth > doc.clientWidth + 1) out.push(`page is ${doc.scrollWidth}px wide`)
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const style = getComputedStyle(el)
      if (style.textOverflow !== 'ellipsis' || el.scrollWidth <= el.clientWidth + 1) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      // Hover it, as a person would: the full text must then be in a tooltip.
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      let titled = false
      for (let p: HTMLElement | null = el, i = 0; p && i < 4; p = p.parentElement, i++)
        if (
          (p.title && p.title.length >= (el.textContent ?? '').trim().length - 1) ||
          p.getAttribute('aria-label')
        )
          titled = true
      if (!titled) out.push(`cut off, no tooltip: “${(el.textContent ?? '').trim().slice(0, 50)}”`)
    }
    return [...new Set(out)]
  })
  for (const f of found) problems.push(`${name}: ${f}`)
  if (shots) {
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `review-${name}.png`) })
  }
}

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
  page.on('pageerror', (err) => errors.push(String(err.stack)))
  await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1600, 900))
  const dir = join(h.home, 'videos')
  mkdirSync(dir, { recursive: true })
  const files: string[] = []
  for (let i = 1; i <= 5; i++) {
    const f = join(dir, `${TITLE}_part_0${i} (2).mp4`)
    makeVideo(f, 180, 300 + i * 70)
    files.push(f)
  }
  const short = join(dir, `${TITLE}_part_49 (2).mp4`)
  makeVideo(short, 30, 900)
  files.push(short)
  await h.app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: paths,
    })) as unknown as typeof dialog.showOpenDialog
  }, files)
}, 240_000)
afterAll(async () => {
  await h?.close()
})

describe('Publish review: long titles, 3-minute videos, no captions', () => {
  it('connects Facebook and Instagram', async () => {
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-facebook').click()
    await page.getByTestId('connect-facebook').click()
    await page.getByTestId('facebook-card').filter({ hasText: 'Mock Page' }).waitFor({ timeout: 20_000 })
    await page.getByTestId('publish-nav-instagram').click()
    await page.getByTestId('link-instagram-page').click()
    await page.getByTestId('instagram-card').filter({ hasText: 'mock.reels' }).waitFor({ timeout: 15_000 })
  })

  it('adds the videos in the Library, and says what happened', async () => {
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('add-videos').click()
    await page.getByTestId('confirm-dialog').waitFor()
    await audit('add-confirm')
    // Escape backs out: nothing is added.
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
    expect((await call<{ total: number }>('listVideos', {})).total).toBe(0)

    await page.getByTestId('add-videos').click()
    await page.getByTestId('confirm-ok').click()
    await page.getByTestId('job-panel').filter({ hasText: 'Added' }).waitFor({ timeout: 60_000 })
    await audit('add-job')
    await page.keyboard.press('Escape')
    expect((await call<{ total: number }>('listVideos', {})).total).toBe(6)
    await audit('library')

    // The same files again: reported as duplicates, and no stray copies in the workspace.
    await page.getByTestId('add-videos').click()
    await page.getByTestId('confirm-ok').click()
    await page.getByTestId('job-panel').filter({ hasText: 'Duplicates' }).waitFor({ timeout: 60_000 })
    expect(await page.getByTestId('job-panel').textContent()).toContain('already in the library')
    await page.keyboard.press('Escape')
    expect(readdirSync(join(h.home, 'workspace', 'library'))).toHaveLength(6)
  }, 120_000)

  it('walks the Queue, its bulk bar and dialogs', async () => {
    await page.getByTestId('publish-nav-queue').click()
    await page.getByTestId('publish-video-row').first().waitFor()
    await audit('queue')
    await page.getByRole('checkbox', { name: 'Select all' }).first().check()
    await audit('queue-selected')
    await page.getByRole('button', { name: 'Caption & platforms' }).click()
    await audit('bulk-edit')
    await page.keyboard.press('Escape')
    await page.getByTestId('bulk-bar').getByRole('button', { name: 'Schedule' }).click()
    await page.getByText(/video\(s\) get a time/).waitFor({ timeout: 15_000 })
    await audit('auto-schedule')
    // Name order holds across Reels (part 49 is short) and Page videos, both ways; each name shows its
    // part number even when cut short.
    const order = () =>
      page
        .getByTestId('auto-schedule')
        .locator('li')
        .evaluateAll((lis) => lis.map((li) => /part_(\d+)/.exec(li.textContent ?? '')?.[1]))
    await expect.poll(order).toEqual(['01', '02', '03', '04', '05', '49'])
    await page.getByTestId('schedule-order').selectOption('filename-desc')
    await expect.poll(order).toEqual(['49', '05', '04', '03', '02', '01'])
    await audit('auto-schedule-desc')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Publish selected' }).click()
    await page.getByTestId('publish-plan').waitFor()
    await page.waitForTimeout(1500)
    await audit('publish-plan')
    await page.keyboard.press('Escape')
  })

  it('opens a 3-minute video', async () => {
    await page.getByTestId('publish-video-row').first().click()
    await page.getByTestId('video-panel').waitFor()
    await audit('video-panel')
    await page.keyboard.press('Escape')
  })

  it('walks Home, Facebook, Instagram, Calendar, Jobs, Activity', async () => {
    for (const screen of [
      'home',
      'facebook',
      'instagram',
      'calendar',
      'jobs',
      'activity',
      'analytics',
      'settings',
    ]) {
      await page.getByTestId(`publish-nav-${screen}`).click()
      await audit(`screen-${screen}`)
    }
  })

  it('found no cut-off text without a tooltip, and no page errors', () => {
    expect(errors).toEqual([])
    expect(problems).toEqual([])
  })
})

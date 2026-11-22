import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixture } from '../engine/helpers'
import { importVideo, launchApp, type AppHandle } from './app'

// 0.6.4: caption tools (add a line, find and replace, add / remove hashtags, the limits, Home's
// "same caption" item) and Auto-split into N equal parts or parts of at most N seconds (mock Meta,
// nothing posted).
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `captions-${name}.png`) })
}

interface Video {
  id: number
  filename: string
  caption: string | null
  hashtags: string[]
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
const captions = async () => (await videos()).map((v) => v.caption)
const splits = () =>
  page.evaluate(
    () => (window as unknown as { __reel: { project: () => { splits: number[] } } }).__reel.project().splits,
  )
const selectAll = async () => {
  await page.getByTestId('publish-nav-queue').click()
  await page.getByTestId('publish-video-row').first().waitFor()
  await page.getByRole('checkbox', { name: 'Select all' }).first().check()
  await page.getByRole('button', { name: 'Caption & platforms' }).click()
}

beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' } })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
  const dir = join(h.home, 'videos')
  mkdirSync(dir, { recursive: true })
  const files = [1, 2, 3].map((n) => {
    const f = join(dir, `Kismat_part_${n}.mp4`)
    execFileSync('ffmpeg', [
      ...['-hide_banner', '-loglevel', 'error', '-y'],
      ...['-f', 'lavfi', '-i', `testsrc2=s=540x960:r=24:d=${3 + n}`],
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

describe('Caption tools', () => {
  it('Home spots planned posts sharing one caption; "Number them" numbers them', async () => {
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('add-videos').click()
    await page.getByTestId('confirm-ok').click()
    await page.getByTestId('job-panel').filter({ hasText: 'Added' }).waitFor({ timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect.poll(async () => (await videos()).length).toBe(3)
    const at = new Date(Date.now() + 3 * 86_400_000)
    at.setMinutes(0, 0, 0)
    await call('bulkUpdate', {
      ids: (await videos()).map((v) => v.id),
      patch: { caption: 'Kismat ki aankh', action: 'SCHEDULE', scheduledAt: at.toISOString() },
    })

    await page.getByTestId('publish-nav-home').click()
    const item = page.getByTestId('attention-same-caption')
    await item.waitFor({ timeout: 15_000 })
    await item.getByTestId('number-captions').click()
    expect(await page.getByTestId('bulk-caption').inputValue()).toBe('Kismat ki aankh {part}')
    await expect.poll(() => page.getByTestId('bulk-number-preview').locator('li').count()).toBe(3)
    await shot('number-them')
    await page.getByTestId('bulk-apply').click()
    await expect.poll(captions).toEqual(['Kismat ki aankh 1', 'Kismat ki aankh 2', 'Kismat ki aankh 3'])
    await item.waitFor({ state: 'detached', timeout: 15_000 })
  })

  it('adds a line at the end and finds and replaces, keeping each caption', async () => {
    await selectAll()
    await page.getByTestId('bulk-caption-mode').selectOption('append')
    await page.getByTestId('bulk-caption').fill('Follow for part {n}+1')
    await expect
      .poll(() => page.getByTestId('bulk-summary').textContent())
      .toContain('3 of 3 video(s) change')
    await page.getByTestId('bulk-apply').click()
    await expect.poll(async () => (await captions())[1]).toBe('Kismat ki aankh 2\nFollow for part 2+1')

    await selectAll()
    await page.getByTestId('bulk-caption-mode').selectOption('find')
    await page.getByTestId('bulk-find').fill('KISMAT KI AANKH')
    await page.getByTestId('bulk-caption').fill('Kismat Ki Aankh |')
    await page.getByTestId('bulk-apply').click()
    await expect.poll(async () => (await captions())[0]).toBe('Kismat Ki Aankh | 1\nFollow for part 1+1')
  })

  it('adds and removes hashtags, warns past 30, and the panel counts them', async () => {
    await selectAll()
    await page.getByTestId('bulk-tag-mode').selectOption('add')
    await page.getByTestId('bulk-tags').fill('#story #hindi')
    await page.getByTestId('bulk-apply').click()
    await expect
      .poll(async () => (await videos()).map((v) => v.hashtags))
      .toEqual([
        ['story', 'hindi'],
        ['story', 'hindi'],
        ['story', 'hindi'],
      ])

    await selectAll()
    await page.getByTestId('bulk-tag-mode').selectOption('remove')
    await page.getByTestId('bulk-tags').fill('HINDI')
    await page.getByTestId('bulk-apply').click()
    await expect.poll(async () => (await videos())[2]!.hashtags).toEqual(['story'])

    // Too many: previewed as a warning before anything is saved.
    await selectAll()
    await page.getByTestId('bulk-tag-mode').selectOption('add')
    await page.getByTestId('bulk-tags').fill(Array.from({ length: 30 }, (_, i) => `t${i}`).join(' '))
    await expect
      .poll(() => page.getByTestId('bulk-summary').textContent())
      .toContain('3 over 30 hashtags (Instagram)')
    await shot('limits')
    await page.getByRole('button', { name: 'Cancel' }).click()

    await page.getByTestId('publish-video-row').filter({ hasText: 'Kismat_part_1' }).click()
    await page.getByTestId('video-panel').waitFor()
    expect(await page.getByTestId('hashtag-count').textContent()).toContain('1/30')
    await page.keyboard.press('Escape')
  })
})

describe('Auto-split modes', () => {
  // burned_1080p2997: 899 frames at 29.97 fps (30 s).
  it('into N equal parts', async () => {
    await page.getByTestId('mode-studio').click()
    await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
    await page.getByTestId('auto-split-button').click()
    await page.getByTestId('auto-split-mode').selectOption('parts')
    await page.getByTestId('quiet-cuts').uncheck()
    await page.getByTestId('auto-split-seconds').fill('3')
    expect(await page.getByTestId('auto-split-hint').textContent()).toBe('3 parts of about 10 s')
    await page.getByTestId('auto-split-apply').click()
    await expect.poll(splits).toEqual([300, 599])
  })

  it('the fewest equal parts of at most N seconds', async () => {
    if (!(await page.getByTestId('auto-split-menu').isVisible()))
      await page.getByTestId('auto-split-button').click()
    await page.getByTestId('auto-split-mode').selectOption('max')
    await page.getByTestId('quiet-cuts').uncheck()
    await page.getByTestId('auto-split-seconds').fill('8')
    expect(await page.getByTestId('auto-split-hint').textContent()).toBe('4 equal parts of about 7 s')
    await page.getByTestId('auto-split-apply').click()
    await page.getByTestId('auto-split-confirm').click()
    await expect.poll(splits).toEqual([225, 450, 674])
    await shot('auto-split')
    expect(errors).toEqual([])
  })
})

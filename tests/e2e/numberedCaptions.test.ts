import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchApp, type AppHandle } from './app'

// One caption for many parts of the same story, with each video's own number: Queue → select all →
// Caption & platforms → "Episode {n}" (mock Meta, nothing posted).
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `numbered-${name}.png`) })
}

const call = <T>(method: string, params: unknown = {}) =>
  page.evaluate(
    ([m, p]) =>
      (
        window as unknown as { reel: { publishing: { call: (m: string, p: unknown) => Promise<unknown> } } }
      ).reel.publishing.call(m as string, p) as Promise<unknown>,
    [method, params] as const,
  ) as Promise<T>
const captions = async () =>
  Object.fromEntries(
    (await call<{ items: Array<{ filename: string; caption: string | null }> }>('listVideos', {})).items.map(
      (v) => [v.filename, v.caption],
    ),
  )

// Out of order on purpose, two with the " (2)" a file manager adds to copies.
const NAMES = ['Chef_part_10 (2).mp4', 'Chef_part_02 (2).mp4', 'Chef_part_01.mp4', 'Chef_part_03.mp4']

beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' } })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
  const dir = join(h.home, 'videos')
  mkdirSync(dir, { recursive: true })
  const files = NAMES.map((name, i) => {
    const f = join(dir, name)
    execFileSync('ffmpeg', [
      ...['-hide_banner', '-loglevel', 'error', '-y'],
      ...['-f', 'lavfi', '-i', 'testsrc2=s=540x960:r=24:d=6'],
      ...['-f', 'lavfi', '-i', `sine=frequency=${300 + i * 90}:sample_rate=48000:duration=6`],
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

describe('Numbered captions in bulk', () => {
  it('adds the videos', async () => {
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-library').click()
    await page.getByTestId('add-videos').click()
    await page.getByTestId('confirm-ok').click()
    await page.getByTestId('job-panel').filter({ hasText: 'Added' }).waitFor({ timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect.poll(async () => Object.keys(await captions()).length).toBe(4)
  }, 90_000)

  it('Episode {n}: 1, 2, 3… in file-name order, previewed before applying', async () => {
    await page.getByTestId('publish-nav-queue').click()
    await page.getByTestId('publish-video-row').first().waitFor()
    await page.getByRole('checkbox', { name: 'Select all' }).first().check()
    await page.getByRole('button', { name: 'Caption & platforms' }).click()
    await page.getByTestId('bulk-caption').fill('Time-Travel Chef · Episode ')
    await page.getByTestId('bulk-token-n').click()
    await page.getByTestId('bulk-caption').press('End')
    await page.getByTestId('bulk-caption').pressSequentially(' 🔥')
    const preview = page.getByTestId('bulk-number-preview')
    await preview.filter({ hasText: 'Episode 1 🔥' }).waitFor()
    expect(await preview.locator('li').first().textContent()).toContain('Chef_part_01.mp4')
    await shot('preview')
    await page.getByTestId('bulk-apply').click()
    await page.getByTestId('bulk-numbering').waitFor({ state: 'detached' })
    expect(await captions()).toEqual({
      'Chef_part_01.mp4': 'Time-Travel Chef · Episode 1 🔥',
      'Chef_part_02 (2).mp4': 'Time-Travel Chef · Episode 2 🔥',
      'Chef_part_03.mp4': 'Time-Travel Chef · Episode 3 🔥',
      'Chef_part_10 (2).mp4': 'Time-Travel Chef · Episode 4 🔥',
    })
  })

  it('Part {part}/{total} reads the number in each file name, with a total you choose', async () => {
    await page.getByRole('checkbox', { name: 'Select all' }).first().check()
    await page.getByRole('button', { name: 'Caption & platforms' }).click()
    await page.getByTestId('bulk-caption').fill('Part {part}/{total}')
    // The total it suggests is the highest part number; 49 is typed instead.
    await expect.poll(() => page.getByTestId('bulk-number-total').getAttribute('placeholder')).toBe('10')
    await page.getByTestId('bulk-number-total').fill('49')
    await page.getByTestId('bulk-number-preview').filter({ hasText: 'Part 10/49' }).waitFor()
    await shot('part-total')
    await page.getByTestId('bulk-apply').click()
    await page.getByTestId('bulk-numbering').waitFor({ state: 'detached' })
    expect(await captions()).toEqual({
      'Chef_part_01.mp4': 'Part 1/49',
      'Chef_part_02 (2).mp4': 'Part 2/49',
      'Chef_part_03.mp4': 'Part 3/49',
      'Chef_part_10 (2).mp4': 'Part 10/49',
    })
    expect(errors).toEqual([])
  })
})

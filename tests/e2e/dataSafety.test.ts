import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchApp, stubOpenDialog, stubSaveDialog, type AppHandle } from './app'

// 0.7.0 data safety (mock Meta): backups listed and restored (and undone), settings exported and
// imported, and the catch-up "push the rest back" after the app was closed for two days (the
// publisher's clock is moved ahead with REEL_MOCK_CLOCK_OFFSET_MS on the second launch).
const home = mkdtempSync(join(tmpdir(), 'reel-safety-'))
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `safety-${name}.png`) })
}

interface Video {
  id: number
  filename: string
  caption: string | null
  instagram: { action: string | null; scheduledAt: string | null } | null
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

async function launch(env: Record<string, string> = {}) {
  h = await launchApp({ home, env: { REEL_MOCK_META: '1', ...env }, start: 'home' })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** Planned times: one a day from tomorrow, on the hour (the first launch's clock). */
const base = Math.ceil((Date.now() + DAY) / HOUR) * HOUR
let planned: string[] = []

beforeAll(async () => {
  await launch()
  const tz = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  await call('updateSettings', { values: { TIMEZONE: tz } })
  const dir = join(home, 'videos')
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
  rmSync(home, { recursive: true, force: true })
})

describe('Backups', () => {
  it('sets up: three planned Instagram posts', async () => {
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
    await expect.poll(async () => (await videos()).length).toBe(3)
    const vs = await videos()
    await call('bulkUpdate', { ids: vs.map((v) => v.id), patch: { caption: 'Kismat ki aankh' } })
    planned = vs.map((_, i) => new Date(base + i * DAY).toISOString())
    for (const [i, v] of vs.entries())
      await call('bulkUpdate', {
        ids: [v.id],
        patch: { instagram: { action: 'SCHEDULE', scheduledAt: planned[i] } },
      })
    expect((await videos()).map((v) => v.instagram?.scheduledAt)).toEqual(planned)
  }, 120_000)

  it('Back up now adds a backup to the list; Restore brings the captions back; it can be undone', async () => {
    await page.getByTestId('publish-nav-settings').click()
    const rows = page.getByTestId('backup-row')
    // The app's own first nightly copy may show up too: count the ones made here.
    const mine = rows.filter({ hasText: 'Made by you' })
    await page.getByTestId('backup-now').click()
    await expect.poll(() => mine.count(), { timeout: 15_000 }).toBe(1)
    expect(await mine.textContent()).toContain('3 video(s), 3 planned')

    const ids = (await videos()).map((v) => v.id)
    await call('bulkUpdate', { ids, patch: { caption: 'changed by mistake' } })
    await mine.getByTestId('backup-restore').click()
    await page.getByTestId('restore-preview').waitFor()
    expect(await page.getByTestId('restore-leaving').count()).toBe(0)
    await shot('restore')
    await page.getByTestId('restore-apply').click()
    await page.getByTestId('restore-dialog').waitFor({ state: 'detached', timeout: 30_000 })
    await page.getByTestId('toast').filter({ hasText: 'Restored the backup' }).waitFor()
    expect((await videos()).map((v) => v.caption)).toEqual(Array(3).fill('Kismat ki aankh'))
    // The plans are still there, and the list now has the copy made before the restore.
    expect((await videos()).map((v) => v.instagram?.scheduledAt)).toEqual(planned)
    await expect.poll(() => rows.filter({ hasText: 'Before a restore' }).count()).toBe(1)

    await rows.filter({ hasText: 'Before a restore' }).getByTestId('backup-restore').click()
    await page.getByTestId('restore-apply').click()
    await page.getByTestId('restore-dialog').waitFor({ state: 'detached', timeout: 30_000 })
    expect((await videos()).map((v) => v.caption)).toEqual(Array(3).fill('changed by mistake'))
    await call('bulkUpdate', { ids, patch: { caption: 'Kismat ki aankh' } })
  }, 90_000)

  it('settings go to a file (no secrets) and come back with a preview', async () => {
    await call('saveCaptionTemplate', { name: 'Episode', caption: 'Ep {n}', hashtags: ['story'] })
    const file = join(home, 'settings.json')
    await stubSaveDialog(h.app, file)
    await page.getByTestId('settings-export').click()
    await page.getByTestId('toast').filter({ hasText: 'Saved' }).waitFor()
    await expect.poll(() => existsSync(file)).toBe(true)
    const json = JSON.parse(readFileSync(file, 'utf8')) as { settings: Record<string, string> }
    expect(readFileSync(file, 'utf8')).not.toMatch(/mock-app-secret/)
    json.settings['REEL_SLOTS'] = '10:00,21:00'
    writeFileSync(file, JSON.stringify(json))
    await stubOpenDialog(h.app, file)
    await page.getByTestId('settings-import').click()
    await page.getByTestId('import-settings-changes').filter({ hasText: 'Reel slots' }).waitFor()
    await shot('import')
    await page.getByTestId('import-settings-apply').click()
    await page.getByTestId('toast').filter({ hasText: 'Imported the settings' }).waitFor()
    expect((await call<{ values: Record<string, string> }>('settings', {})).values.REEL_SLOTS).toBe(
      '10:00,21:00',
    )
  })
})

describe('Catch-up after two days away', () => {
  it('push the rest back keeps the order and spacing, and can be undone', async () => {
    await h.close()
    // The first launch's clock + 2 days 6 hours: the first two posts are overdue, the third isn't.
    await launch({ REEL_MOCK_CLOCK_OFFSET_MS: String(2 * DAY + 6 * HOUR) })
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-home').click()
    await page.getByTestId('catch-up-open').click()
    await page.getByTestId('catch-up-dialog').waitFor()
    await page.getByRole('button', { name: 'Push the rest back' }).click()
    await page.getByTestId('catch-up-summary').filter({ hasText: '2 missed and 1 later' }).waitFor()
    expect(await page.getByTestId('catch-up-preview').textContent()).toContain('Kismat')
    await shot('push-back')
    await page.getByTestId('catch-up-apply').click()
    await page.getByTestId('toast').filter({ hasText: 'day(s) later' }).waitFor()
    const moved = (await videos()).map((v) => Date.parse(v.instagram!.scheduledAt!))
    // The first missed one was ~1 day 5 h behind the clock: whole days, so 2 days later, same time.
    expect(moved[0]! - Date.parse(planned[0]!)).toBe(2 * DAY)
    expect(moved[1]! - moved[0]!).toBe(Date.parse(planned[1]!) - Date.parse(planned[0]!))
    expect(moved[2]! - moved[1]!).toBe(Date.parse(planned[2]!) - Date.parse(planned[1]!))

    await page.getByTestId('toast').filter({ hasText: 'day(s) later' }).getByTestId('toast-action').click()
    await expect.poll(async () => (await videos()).map((v) => v.instagram?.scheduledAt)).toEqual(planned)
    expect(errors).toEqual([])
  }, 90_000)
})

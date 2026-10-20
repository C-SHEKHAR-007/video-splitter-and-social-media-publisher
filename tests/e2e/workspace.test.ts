import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { QueueState } from '@shared/export'
import type { RunManifest } from '@shared/workspace'
import { fixture, streams } from '../engine/helpers'
import { importVideo, launchApp, screenshotDir, type AppHandle } from './app'

let home: string
let h: AppHandle
let page: Page
const projectDir = () => join(home, 'workspace', 'projects', 'burned_1080p2997')
const queue = () =>
  page.evaluate(() => (window as unknown as { __reel: { queue: () => QueueState } }).__reel.queue())
const runs = () => readdirSync(join(projectDir(), 'exports'))
const manifest = (run: string) =>
  JSON.parse(readFileSync(join(projectDir(), 'exports', run, '.reel', 'run.json'), 'utf8')) as RunManifest

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'reel-e2e-ws-'))
})
afterAll(async () => {
  await h?.close()
  rmSync(home, { recursive: true, force: true })
})

describe('revision 5: interrupted exports resume after a restart', () => {
  it('quits in the middle of an export', async () => {
    h = await launchApp({ home })
    page = h.page
    await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
    await page.getByTestId('auto-split-button').click()
    await page.getByTestId('auto-split-seconds').fill('10')
    await page.getByTestId('auto-split-apply').click()
    await expect.poll(() => page.getByTestId('part-card').count()).toBe(3)
    await page.keyboard.press('Control+e')
    await page.getByRole('button', { name: 'High' }).click()
    await page.getByTestId('checks-ok').waitFor()
    await page.getByTestId('export-start').click()
    await expect.poll(async () => (await queue()).jobs[0]?.status, { timeout: 30_000 }).toBe('rendering')
    await h.app.close()
    const [run] = runs()
    expect(manifest(run!).status).toBe('running') // as a crash would leave it
  })

  it('finds the export interrupted on the next launch and resumes it from History', async () => {
    h = await launchApp({ home })
    page = h.page
    const [run] = runs()
    const m = manifest(run!)
    expect(m.status).toBe('interrupted')
    expect(m.jobs.map((j) => j.status)).toEqual(['interrupted', 'interrupted', 'interrupted'])
    expect(readdirSync(join(projectDir(), 'exports', run!)).filter((n) => n.endsWith('.mp4'))).toEqual([])

    const item = page.locator('[data-testid=project-item][data-name=burned_1080p2997]')
    await item.waitFor()
    const shots = screenshotDir()
    if (shots) await page.screenshot({ path: join(shots, 'welcome-projects.png') })
    expect(await item.getByTestId('run-status').getAttribute('data-status')).toBe('interrupted')
    await item.click()
    await expect
      .poll(() => page.getByTestId('toast').textContent())
      .toContain('was interrupted: 3 part(s) left')

    await page.getByTestId('history-button').click()
    const row = page.getByTestId('history-run')
    await expect.poll(() => row.getAttribute('data-status')).toBe('interrupted')
    expect(await page.getByTestId('history-retry').textContent()).toBe('Resume 3')
    const dir = screenshotDir()
    if (dir) await page.screenshot({ path: join(dir, 'history-interrupted.png') })
    await page.getByTestId('history-retry').click()

    await expect
      .poll(
        async () => {
          const q = await queue()
          return q.jobs.length === 3 && !q.running
        },
        { timeout: 240_000 },
      )
      .toBe(true)
    const state = await queue()
    expect(state.runDir).toBe(join(projectDir(), 'exports', run!))
    expect(state.jobs.map((j) => j.status)).toEqual(['done', 'done', 'done'])
    for (const [n, frames] of [
      [1, '300'],
      [2, '299'],
      [3, '300'],
    ] as const) {
      const file = join(state.runDir!, `burned_1080p2997_part_0${n}.mp4`)
      expect(existsSync(file)).toBe(true)
      expect(streams(file).find((s) => s.codec_type === 'video')!.nb_frames).toBe(frames)
    }
    expect(manifest(run!).status).toBe('done')
    expect(runs()).toHaveLength(1) // resumed in place, not a new export
  }, 300_000)
})

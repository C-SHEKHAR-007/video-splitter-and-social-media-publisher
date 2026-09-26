import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixture } from '../engine/helpers'
import {
  blurInputs,
  importVideo,
  launchApp,
  screenshotDir,
  stubOpenDialog,
  stubSaveDialog,
  type AppHandle,
} from './app'

interface Hooks {
  project: () => {
    name: string
    splits: number[]
    partMeta: Record<string, { name?: string; excluded?: boolean }>
    layers: { name: string; text?: string }[]
    source: { path: string } | null
    canvas: { background: { type: string; color?: string } }
    export: { filenamePattern: string }
  }
  safeAreaIntrusions: () => string[]
}

let home: string
let dir: string
let h: AppHandle
let page: Page
const savedPath = () => join(dir, 'drama.reelproj.json')
const project = () => page.evaluate(() => (window as unknown as { __reel: Hooks }).__reel.project())

async function goToFrame(f: number): Promise<void> {
  const field = page.getByTestId('frame-field')
  await field.click()
  await field.fill(String(f))
  await field.press('Enter')
  await blurInputs(page)
}

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'reel-e2e-home-'))
  dir = mkdtempSync(join(tmpdir(), 'reel-e2e-projects-'))
})
afterAll(async () => {
  await h?.close()
  rmSync(home, { recursive: true, force: true })
  rmSync(dir, { recursive: true, force: true })
})

describe('Phase 7: projects and templates', () => {
  it('saves a project and clears the unsaved marker', async () => {
    h = await launchApp({ home })
    page = h.page
    await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
    await page.getByRole('button', { name: 'Text', exact: true }).click()
    await page.getByTestId('text-input').fill('Part {part}/{total} 🔥')
    await blurInputs(page)
    await page.keyboard.press('Escape')
    for (const f of [300, 600]) {
      await goToFrame(f)
      await page.keyboard.press('s')
    }
    await page.getByTestId('part-exclude').nth(2).click()
    await page.getByTestId('bg-color').fill('#224466')
    await blurInputs(page)
    await expect.poll(() => page.getByTestId('dirty-dot').count()).toBe(1)

    await stubSaveDialog(h.app, savedPath())
    await page.keyboard.press('Control+s')
    await expect.poll(() => existsSync(savedPath())).toBe(true)
    await expect.poll(() => page.getByTestId('dirty-dot').count()).toBe(0)
    expect(await page.title()).toBe('burned_1080p2997 — Reel Studio')
  })

  it('autosaves later changes', async () => {
    await page.getByTestId('project-name').fill('Drama after save')
    await blurInputs(page)
    await expect.poll(() => page.title()).toBe('• Drama after save — Reel Studio')
    await expect
      .poll(() => (existsSync(join(home, 'autosave')) ? readdirSync(join(home, 'autosave')).length : 0), {
        timeout: 8000,
      })
      .toBe(1)
    await h.app.close()
  })

  it('offers to restore unsaved work on the next launch, with the video', async () => {
    h = await launchApp({ home })
    page = h.page
    await page.getByTestId('confirm-dialog').waitFor()
    expect(await page.getByTestId('confirm-dialog').textContent()).toContain('Drama after save')
    await page.getByTestId('confirm-ok').click()
    await expect.poll(() => project().then((p) => p.name)).toBe('Drama after save')
    const p = await project()
    expect(p.splits).toEqual([300, 600])
    expect(p.partMeta).toEqual({ '600': { excluded: true } })
    expect(p.layers.map((l) => l.text)).toEqual(['Part {part}/{total} 🔥'])
    expect(p.canvas.background).toEqual({ type: 'color', color: '#224466' })
    // The restored video streams (main authorised its path when reading the autosave).
    await page.waitForFunction(
      () => (document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')?.readyState ?? 0) >= 2,
    )
    expect(await page.getByTestId('dirty-dot').count()).toBe(1)
  })

  it('reopens the saved version from Recent, asking before discarding changes', async () => {
    await page.getByTestId('recent-button').click()
    await page.getByTestId('recent-item').first().click()
    await page.getByTestId('confirm-ok').click() // discard the restored changes
    await expect.poll(() => project().then((p) => p.name)).toBe('burned_1080p2997')
    expect(await page.getByTestId('dirty-dot').count()).toBe(0)
    expect(await page.getByTestId('part-card').count()).toBe(3)
  })

  it('relinks a project whose video was moved', async () => {
    const moved = join(dir, 'moved.mp4')
    copyFileSync(fixture('burned_1080p2997.mp4'), moved)
    await stubOpenDialog(h.app, moved)
    await page.getByRole('button', { name: 'Replace video' }).click()
    await expect.poll(() => project().then((p) => p.source?.path)).toBe(moved)
    await goToFrame(450)
    await page.keyboard.press('s')
    await stubSaveDialog(h.app, join(dir, 'moved.reelproj.json'))
    await page.getByTestId('save-button').click({ modifiers: ['Shift'] })
    await expect.poll(() => existsSync(join(dir, 'moved.reelproj.json'))).toBe(true)
    unlinkSync(moved)

    await stubOpenDialog(h.app, join(dir, 'moved.reelproj.json'))
    await page.getByTestId('open-button').click()
    await page.getByTestId('confirm-dialog').filter({ hasText: 'Video not found' }).waitFor()
    await stubOpenDialog(h.app, fixture('burned_1080p2997.mp4'))
    await page.getByTestId('confirm-ok').click()
    await expect.poll(() => project().then((p) => p.source?.path)).toBe(fixture('burned_1080p2997.mp4'))
    expect((await project()).splits).toEqual([450])
    await page.waitForFunction(
      () => (document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')?.readyState ?? 0) >= 2,
    )
  })

  it('applies the Drama template to a 4:3 video, inside its zones and the safe area', async () => {
    await page.getByRole('button', { name: 'New' }).click()
    if (await page.getByTestId('confirm-dialog').count()) await page.getByTestId('confirm-ok').click()
    await importVideo(h, fixture('sd_4x3.mp4'), '150')
    await page.getByTestId('templates-button').click()
    await expect.poll(() => page.getByTestId('template-card').count()).toBeGreaterThanOrEqual(3)
    await page.locator('[data-testid=template-card][data-name=Drama] button').first().click()
    await expect
      .poll(() => project().then((p) => p.layers.map((l) => l.name)))
      .toEqual(['Tag', 'Title', 'Part'])
    const intrusions = await page.evaluate(() =>
      (window as unknown as { __reel: Hooks }).__reel.safeAreaIntrusions(),
    )
    expect(intrusions).toEqual([])
    const dirShot = screenshotDir()
    if (dirShot) await page.screenshot({ path: join(dirShot, 'phase7-drama-4x3.png') })
    await page.keyboard.press('Control+z')
    await expect.poll(() => project().then((p) => p.layers.length)).toBe(0)
    await page.keyboard.press('Control+Shift+z')
  })

  it('saves the design as a user template and deletes it', async () => {
    await page.getByTestId('templates-button').click()
    await page.getByTestId('template-name').fill('My look')
    await page.getByTestId('template-save').click()
    await expect.poll(() => page.locator('[data-testid=template-card][data-name="My look"]').count()).toBe(1)
    expect(readdirSync(join(home, 'templates'))).toHaveLength(1)
    await page.getByRole('button', { name: 'Delete My look' }).click()
    await page.getByTestId('confirm-ok').click()
    await expect.poll(() => page.locator('[data-testid=template-card][data-name="My look"]').count()).toBe(0)
    expect(readdirSync(join(home, 'templates'))).toHaveLength(0)
    await page.getByRole('button', { name: 'Close templates' }).click()
  })
})

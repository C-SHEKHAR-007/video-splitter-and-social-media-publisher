import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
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
const projectsDir = () => join(home, 'workspace', 'projects')
const dramaDir = () => join(projectsDir(), 'burned_1080p2997')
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

describe('Phase 7 / revision 5: projects in the workspace, and templates', () => {
  it('imports a video into its own project folder, leaving the original untouched', async () => {
    h = await launchApp({ home })
    page = h.page
    const original = fixture('burned_1080p2997.mp4')
    const mtime = statSync(original).mtimeMs
    await importVideo(h, original, '899')
    const copy = join(dramaDir(), 'source', 'burned_1080p2997.mp4')
    expect((await project()).source?.path).toBe(copy)
    expect(statSync(copy).size).toBe(statSync(original).size)
    expect(statSync(original).mtimeMs).toBe(mtime)
    expect(existsSync(join(dramaDir(), 'project.reelproj'))).toBe(true)
    expect(readdirSync(dramaDir()).sort()).toEqual(['exports', 'history.json', 'project.reelproj', 'source'])
  })

  it('saves every change into the project folder by itself', async () => {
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
    await page.getByTestId('project-name').fill('Drama after save')
    await blurInputs(page)
    // No Save needed: the unsaved marker clears once the project file is written.
    await expect.poll(() => page.title(), { timeout: 8000 }).toBe('Drama after save — Reel Studio')
    expect(await page.getByTestId('dirty-dot').count()).toBe(0)
    const saved = readFileSync(join(dramaDir(), 'project.reelproj'), 'utf8')
    expect(saved).toContain('#224466')
    expect(saved).toContain('Drama after save')
    // Workspace projects need no separate crash copy.
    expect(existsSync(join(home, 'autosave')) ? readdirSync(join(home, 'autosave')) : []).toEqual([])
    await h.app.close()
  })

  it('lists the project on the next launch and reopens it with its video', async () => {
    h = await launchApp({ home })
    page = h.page
    const item = page.locator('[data-testid=project-item][data-name="Drama after save"]')
    await item.waitFor()
    expect(await page.getByTestId('confirm-dialog').count()).toBe(0) // nothing to restore
    await item.click()
    await expect.poll(() => project().then((p) => p.name)).toBe('Drama after save')
    const p = await project()
    expect(p.splits).toEqual([300, 600])
    expect(p.partMeta).toEqual({ '600': { excluded: true } })
    expect(p.layers.map((l) => l.text)).toEqual(['Part {part}/{total} 🔥'])
    expect(p.canvas.background).toEqual({ type: 'color', color: '#224466' })
    await page.waitForFunction(
      () => (document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')?.readyState ?? 0) >= 2,
    )
    expect(await page.getByTestId('dirty-dot').count()).toBe(0)
    expect(await page.getByTestId('part-card').count()).toBe(3)
  })

  it('saves a copy of the project file elsewhere on Shift-click', async () => {
    await stubSaveDialog(h.app, join(dir, 'copy.reelproj'))
    await page.getByTestId('save-button').click({ modifiers: ['Shift'] })
    await expect.poll(() => existsSync(join(dir, 'copy.reelproj'))).toBe(true)
    expect(useOf(join(dir, 'copy.reelproj')).name).toBe('Drama after save')
  })

  it('a copy saved under a name typed without an extension gets one', async () => {
    await stubSaveDialog(h.app, join(dir, 'typed name'))
    await page.getByTestId('save-button').click({ modifiers: ['Shift'] })
    await expect.poll(() => existsSync(join(dir, 'typed name.reelproj'))).toBe(true)
    expect(existsSync(join(dir, 'typed name'))).toBe(false)
  })

  it('brings a project file from elsewhere into the workspace, copying its video', async () => {
    const outside = join(dir, 'outside.mp4')
    copyFileSync(fixture('burned_1080p2997.mp4'), outside)
    writeLegacy(join(dir, 'legacy.reelproj'), 'Legacy show', outside, [450])
    await stubOpenDialog(h.app, join(dir, 'legacy.reelproj'))
    await page.getByTestId('open-button').click()
    const legacyDir = join(projectsDir(), 'Legacy show')
    await expect
      .poll(() => project().then((p) => p.source?.path), { timeout: 15_000 })
      .toBe(join(legacyDir, 'source', 'outside.mp4'))
    expect((await project()).splits).toEqual([450])
    expect(existsSync(outside)).toBe(true) // the original stays where it was
    await expect.poll(() => existsSync(join(legacyDir, 'project.reelproj'))).toBe(true)
    const history = readFileSync(join(legacyDir, 'history.json'), 'utf8')
    expect(history).toContain('project-imported')
    expect(history).toContain('source-imported')
  })

  it('relinks a project whose video is missing by copying the located video in', async () => {
    writeLegacy(join(dir, 'missing.reelproj'), 'Missing video', join(dir, 'gone.mp4'), [450])
    await stubOpenDialog(h.app, join(dir, 'missing.reelproj'))
    await page.getByTestId('open-button').click()
    await page.getByTestId('confirm-dialog').filter({ hasText: 'Video not found' }).waitFor()
    await stubOpenDialog(h.app, fixture('burned_1080p2997.mp4'))
    await page.getByTestId('confirm-ok').click()
    await expect
      .poll(() => project().then((p) => p.source?.path), { timeout: 15_000 })
      .toBe(join(projectsDir(), 'Missing video', 'source', 'burned_1080p2997.mp4'))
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

  it('keeps a crash copy of work that has no project folder yet, and offers it back', async () => {
    await page.getByRole('button', { name: 'New' }).click()
    if (await page.getByTestId('confirm-dialog').count()) await page.getByTestId('confirm-ok').click()
    await page.getByTestId('welcome-blank').click() // design first, video later
    await page.getByTestId('project-name').fill('Sketch')
    await blurInputs(page)
    await page.getByRole('button', { name: 'Text', exact: true }).click()
    await blurInputs(page)
    await expect
      .poll(() => (existsSync(join(home, 'autosave')) ? readdirSync(join(home, 'autosave')).length : 0), {
        timeout: 8000,
      })
      .toBe(1)
    await h.app.close()
    h = await launchApp({ home })
    page = h.page
    await page.getByTestId('confirm-dialog').filter({ hasText: 'Sketch' }).waitFor()
    await page.getByTestId('confirm-ok').click()
    await expect.poll(() => project().then((p) => p.layers.length)).toBe(1)
    expect(await page.getByTestId('dirty-dot').count()).toBe(1)
  })
})

/** A project file as older versions saved it: anywhere, pointing at a video anywhere. */
function writeLegacy(path: string, name: string, video: string, splits: number[]): void {
  const file = JSON.parse(readFileSync(join(dramaDir(), 'project.reelproj'), 'utf8')) as {
    project: { id: string; name: string; splits: number[]; partMeta: unknown; source: { path: string } }
  }
  file.project.id = `${name}-id`
  file.project.name = name
  file.project.splits = splits
  file.project.partMeta = {}
  file.project.source.path = video
  writeFileSync(path, JSON.stringify(file))
}

function useOf(path: string): { name: string } {
  return (JSON.parse(readFileSync(path, 'utf8')) as { project: { name: string } }).project
}

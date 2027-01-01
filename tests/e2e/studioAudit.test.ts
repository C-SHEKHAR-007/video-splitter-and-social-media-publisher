import { readdirSync, readFileSync, rmSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Project } from '@/models/project'
import { parseProjectFile } from '@/services/project/projectFile'
import { fixture } from '../engine/helpers'
import { importVideo, launchApp, type AppHandle } from './app'

// The 1.0.1 Studio audit, where only the real app can tell (Chromium's frame times, focus, closing).
let home: string
let h: AppHandle
let page: Page
const project = () =>
  page.evaluate(() => (window as unknown as { __reel: { project: () => Project } }).__reel.project())
const frame = () => page.getByTestId('frame-field').inputValue()
const savedName = () => {
  const dir = join(home, 'workspace', 'projects')
  const [name] = readdirSync(dir)
  return parseProjectFile(readFileSync(join(dir, name!, 'project.reelproj'), 'utf8')).name
}

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'reel-e2e-audit-'))
  h = await launchApp({ home })
  page = h.page
  await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
  await page.waitForFunction(
    () => document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!.readyState >= 2,
  )
})
afterAll(async () => {
  await h?.close()
  rmSync(home, { recursive: true, force: true })
})

describe('Studio audit fixes in the real app', () => {
  it('→ moves one frame every time, once the picture has settled', async () => {
    await page.keyboard.press('Escape')
    await page.keyboard.press('Home')
    for (let f = 1; f <= 8; f++) {
      await page.keyboard.press('ArrowRight')
      await page.waitForTimeout(200) // the frame callback may still change it: that was the bug
      expect(await frame()).toBe(String(f))
    }
  })

  it('an icon SVG without a width and height is drawn', async () => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Image', exact: true }).first().click(),
    ])
    await chooser.setFiles({
      name: 'icon.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#f00"/></svg>',
      ),
    })
    const red = () =>
      page.evaluate(() => {
        const c = document.querySelector<HTMLCanvasElement>('[data-testid=overlay-canvas]')!
        const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
        let n = 0
        for (let i = 0; i < data.length; i += 4) if (data[i]! > 200 && data[i + 3]! > 200) n++
        return n
      })
    await expect.poll(red).toBeGreaterThan(1000)
  })

  it('Enter on Cancel cancels', async () => {
    await page.getByTestId('templates-button').click()
    await page.getByTestId('template-card').first().getByRole('button').first().click()
    const dialog = page.getByTestId('confirm-dialog')
    await dialog.getByRole('button', { name: 'Cancel' }).focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => dialog.count()).toBe(0)
    expect((await project()).layers.map((l) => l.name)).toEqual(['icon'])
    await page.getByRole('button', { name: 'Close templates' }).click()
  })

  it('Ctrl+Z with the opacity slider focused takes back the opacity only; Redo brings it back', async () => {
    await page.getByRole('button', { name: 'Text', exact: true }).first().click()
    const colour = async () => {
      const layer = (await project()).layers.at(-1)!
      return layer.type === 'text' ? layer.color : layer.name
    }
    await page.getByTestId('text-color-alpha').focus()
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    const faded = await colour()
    expect(faded).toMatch(/^#FFFFFF[0-9A-F]{2}$/)
    await page.keyboard.press('Control+z')
    await expect.poll(colour).toBe('#FFFFFF')
    await page.keyboard.press('Control+Shift+z')
    await expect.poll(colour).toBe(faded)
  })

  it('an edit made just before quitting, or before closing the window, is saved', async () => {
    await page.getByTestId('project-name').fill('Quit edit')
    await h.app.close()
    expect(savedName()).toBe('Quit edit')

    h = await launchApp({ home })
    page = h.page
    await page.getByTestId('project-item').first().click()
    await expect.poll(() => page.getByTestId('project-name').inputValue()).toBe('Quit edit')
    await page.getByTestId('project-name').fill('Close edit')
    const gone = h.app.waitForEvent('close')
    await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close()).catch(() => {})
    await gone
    expect(savedName()).toBe('Close edit')
  })
})

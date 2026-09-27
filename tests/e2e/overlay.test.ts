import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixture } from '../engine/helpers'
import {
  blurInputs,
  importVideo,
  launchApp,
  screenshotDir,
  setCanvas,
  stageScale,
  type AppHandle,
} from './app'

let h: AppHandle
let page: Page

beforeAll(async () => {
  h = await launchApp()
  page = h.page
  await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
  await setCanvas(page, '9:16')
})
afterAll(() => h?.close())

/** Reads layers through the dev-only test hook (src/dev/testHooks.ts). */
async function layers(): Promise<
  {
    id: string
    type: string
    x: number
    y: number
    width: number
    height: number
    rotation: number
    text?: string
    name: string
  }[]
> {
  return page.evaluate(() => (window as unknown as { __reel: { layers: () => never } }).__reel.layers())
}

/** Counts overlay-canvas pixels in a design-space rect that satisfy a predicate. */
async function countPixels(
  canvasId: string,
  rect: [number, number, number, number],
  kind: 'white' | 'colored' | 'gold' | 'any',
): Promise<number> {
  return page.evaluate(
    ([id, [x, y, w, hgt], k]) => {
      const c = document.querySelector<HTMLCanvasElement>(`[data-testid=${id}]`)!
      const d = c.getContext('2d')!.getImageData(x, y, w, hgt).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) {
        const [r, g, b, a] = [d[i]!, d[i + 1]!, d[i + 2]!, d[i + 3]!]
        if (a < 200) continue
        const sat = Math.max(r, g, b) - Math.min(r, g, b)
        if (
          k === 'any' ||
          (k === 'white' && r > 240 && g > 240 && b > 240) ||
          (k === 'colored' && sat > 120) ||
          (k === 'gold' && r > 240 && Math.abs(g - 196) < 12 && b < 20)
        )
          n++
      }
      return n
    },
    [canvasId, rect, kind] as const,
  )
}

async function redraw(): Promise<void> {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
}

async function setText(text: string): Promise<void> {
  const input = page.getByTestId('text-input')
  await input.click()
  await input.fill(text)
  await blurInputs(page)
  await redraw()
}

describe('Phase 3: overlay system in the real app', () => {
  it('adds a text layer that the shared renderer draws into the top zone', async () => {
    await page.getByRole('button', { name: 'Text', exact: true }).click()
    await expect.poll(() => layers().then((l) => l.length)).toBe(1)
    await page.getByTestId('selection-box').waitFor()
    await setText('🔥 NEW EPISODE')
    const l = (await layers())[0]!
    expect(l.text).toBe('🔥 NEW EPISODE')
    // Top zone is 0..656; the title sits in it, and the emoji draws in colour.
    await expect.poll(() => countPixels('overlay-canvas', [0, 0, 1080, 656], 'white')).toBeGreaterThan(2000)
    await expect.poll(() => countPixels('overlay-canvas', [0, 0, 1080, 656], 'colored')).toBeGreaterThan(300)
    expect(await countPixels('overlay-canvas', [0, 700, 1080, 1220], 'any')).toBe(0)
  })

  it('loads the bundled Poppins and emoji fonts', async () => {
    const fonts = await page.evaluate(async () => {
      await document.fonts.ready
      return {
        poppins: document.fonts.check('800 80px "Poppins"', 'NEW'),
        emoji: document.fonts.check('80px "Reel Emoji"', '🔥'),
        loaded: [...document.fonts]
          .filter((f) => f.status === 'loaded')
          .map((f) => f.family.replace(/"/g, '')),
      }
    })
    expect(fonts.poppins).toBe(true)
    expect(fonts.emoji).toBe(true)
    expect(fonts.loaded).toEqual(expect.arrayContaining(['Poppins', 'Reel Emoji']))
  })

  it('records typing in the text field as one undo step', async () => {
    await page.keyboard.press('Control+z')
    await expect.poll(() => layers().then((l) => l[0]!.text)).toBe('Your title')
    await page.keyboard.press('Control+Shift+z')
    await expect.poll(() => layers().then((l) => l[0]!.text)).toBe('🔥 NEW EPISODE')
  })

  it('drags a layer as one undo step', async () => {
    const k = await stageScale(page)
    const before = (await layers())[0]!
    const box = (await page.getByTestId('selection-box').boundingBox())!
    await page.keyboard.down('Alt') // no snapping, exact delta
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++)
      await page.mouse.move(box.x + box.width / 2 + i * 6, box.y + box.height / 2 + i * 3)
    await page.mouse.up()
    await page.keyboard.up('Alt')
    const after = (await layers())[0]!
    expect(after.x - before.x).toBeCloseTo(60 / k, -0.5)
    expect(after.y - before.y).toBeCloseTo(30 / k, -0.5)
    await page.keyboard.press('Control+z')
    const undone = (await layers())[0]!
    expect([undone.x, undone.y]).toEqual([before.x, before.y])
  })

  it('snaps the layer centre to the canvas centre', async () => {
    const before = (await layers())[0]!
    // Move it off-centre by 3 design px with the keyboard, then drag by a hair: snapping pulls it back.
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
    expect((await layers())[0]!.x).toBe(before.x + 3)
    const box = (await page.getByTestId('selection-box').boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2)
    await page.mouse.move(box.x + box.width / 2 + 3, box.y + box.height / 2)
    await page.mouse.up()
    const l = (await layers())[0]!
    expect(l.x + l.width / 2).toBe(540)
  })

  it('resizes from the right handle and rotates from the top handle', async () => {
    const k = await stageScale(page)
    const before = (await layers())[0]!
    const e = (await page.locator('[data-handle=e]').boundingBox())!
    await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2)
    await page.mouse.down()
    await page.mouse.move(e.x + e.width / 2 - 40, e.y + e.height / 2, { steps: 5 })
    await page.mouse.up()
    const resized = (await layers())[0]!
    expect(before.width - resized.width).toBeCloseTo(40 / k, -0.5)
    expect(resized.x).toBe(before.x)

    const r = (await page.locator('[data-handle=rotate]').boundingBox())!
    const sel = (await page.getByTestId('selection-box').boundingBox())!
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
    await page.mouse.down()
    // Swing to the right of the centre, level with it: 90°.
    await page.mouse.move(sel.x + sel.width + 200, sel.y + sel.height / 2, { steps: 8 })
    await page.mouse.up()
    expect((await layers())[0]!.rotation).toBe(90)
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    const restored = (await layers())[0]!
    expect([restored.width, restored.rotation]).toEqual([before.width, 0])
  })

  it('renders Devanagari with the bundled Noto Sans Devanagari', async () => {
    await page.getByRole('button', { name: 'Text', exact: true }).click()
    await expect.poll(() => layers().then((l) => l.length)).toBe(2)
    await page.getByTestId('anchor-select').selectOption('bottom-zone')
    const y = page.getByTestId('layer-y')
    await y.click()
    await y.fill('150')
    await blurInputs(page)
    await setText('नया एपिसोड · Part {part}/{total}')
    const ok = await page.evaluate(async () => {
      await document.fonts.ready
      return document.fonts.check('800 80px "Noto Sans Devanagari"', 'नया')
    })
    expect(ok).toBe(true)
    await expect
      .poll(() => countPixels('overlay-canvas', [0, 1264, 1080, 656], 'white'))
      .toBeGreaterThan(2000)
  })

  it('adds a logo from an image file', async () => {
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Logo', exact: true }).click()
    await (await chooser).setFiles(fixture('logo.png'))
    await expect.poll(() => layers().then((l) => l.length)).toBe(3)
    const logo = (await layers())[2]!
    expect([logo.type, logo.width, logo.height, logo.name]).toEqual(['image', 200, 200, 'Logo'])
    await redraw()
    await expect
      .poll(() => countPixels('overlay-canvas', [0, 1264, 1080, 656], 'gold'))
      .toBeGreaterThan(20_000)
  })

  it('deletes with Delete and restores with undo', async () => {
    await blurInputs(page)
    await page.keyboard.press('Delete')
    await expect.poll(() => layers().then((l) => l.length)).toBe(2)
    await page.keyboard.press('Control+z')
    await expect.poll(() => layers().then((l) => l.length)).toBe(3)
  })

  it('changes the background colour through the background canvas', async () => {
    await page.keyboard.press('Escape')
    const field = page.getByTestId('bg-color')
    await field.click()
    await field.fill('#203040')
    await blurInputs(page)
    await redraw()
    const px = await page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('[data-testid=background-canvas]')!
      return Array.from(c.getContext('2d')!.getImageData(5, 5, 1, 1).data)
    })
    expect(px).toEqual([0x20, 0x30, 0x40, 255])
  })

  it('fills the canvas with the video from the Video panel', async () => {
    await page.getByTestId('video-row').click()
    await page.getByTestId('video-fill').click()
    const style = await page
      .getByTestId('preview-video')
      .evaluate((v) => [(v as HTMLVideoElement).style.left, (v as HTMLVideoElement).style.height])
    expect(style).toEqual(['-1166px', '1920px'])
    await page.getByTestId('video-fit').click()
    const dir = screenshotDir()
    if (dir) await page.screenshot({ path: join(dir, 'phase3-design.png') })
  })
})

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixture } from '../engine/helpers'
import { blurInputs, importVideo, launchApp, setCanvas, stageScale, type AppHandle } from './app'

// 0.7.3 Studio power tools: several layers at once (Shift+click, Ctrl+A, align, distribute, group drag,
// nudge, delete), copy/paste also onto another canvas size, saved text styles, stage zoom, safe-area
// presets, J/K/L and playback speed.
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `power-${name}.png`) })
}

interface Layer {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  fontSize?: number
  box?: unknown
  anchor: string
}
const project = () =>
  page.evaluate(() =>
    (
      window as unknown as {
        __reel: {
          project: () => {
            canvas: { width: number; height: number; safeArea: { top: number } }
            layers: Layer[]
          }
        }
      }
    ).__reel.project(),
  )
const layers = async () => (await project()).layers
const addText = async () => {
  await page.getByRole('button', { name: 'Text', exact: true }).click()
  await blurInputs(page)
}

beforeAll(async () => {
  h = await launchApp()
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
  await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
  await setCanvas(page, '9:16')
}, 60_000)
afterAll(async () => {
  await h?.close()
})

describe('Several layers', () => {
  it('Shift+click in the layer list selects several; align them in one undo step', async () => {
    await addText()
    await addText()
    await addText()
    // Spread them out so aligning has something to do.
    const ids = (await layers()).map((l) => l.id)
    await page.evaluate((all) => {
      const r = (window as unknown as { __reel: { updateLayer: (id: string, p: object) => void } }).__reel
      all.forEach((id, i) => r.updateLayer(id, { x: 100 + i * 150, y: 300 + i * 200 }))
    }, ids)
    const rows = page.getByTestId('layer-row')
    // On the name (a selected row's middle has its buttons); keys held as a person would (Playwright's
    // click modifiers don't reach Electron here).
    const onName = { position: { x: 40, y: 16 } }
    await rows.nth(0).click(onName)
    await page.keyboard.down('Shift')
    await rows.nth(1).click(onName)
    await page.keyboard.up('Shift')
    await page.keyboard.down('Control')
    await rows.nth(2).click(onName)
    await page.keyboard.up('Control')
    await page.getByTestId('multi-layer-props').filter({ hasText: '3 layers selected' }).waitFor()
    expect(await page.getByTestId('multi-selection-box').count()).toBe(3)
    await shot('multi')
    await page.getByTestId('multi-align-left').click()
    await expect.poll(async () => new Set((await layers()).map((l) => l.x)).size).toBe(1)
    await blurInputs(page)
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await layers()).map((l) => l.x)).toEqual([100, 250, 400])
  })

  it('drag any of them: they all move; arrows nudge them all; distribute evens the gaps', async () => {
    const before = await layers()
    const scale = await stageScale(page)
    const box = (await page.getByTestId('group-box').boundingBox())!
    // Grab a selected layer (the first one's top-left area) and move 60 canvas px right.
    const first = before[0]!
    const stage = (await page.getByTestId('interaction-layer').boundingBox())!
    const sx = stage.x + (first.x + 10) * scale
    const sy = stage.y + (first.y + 10) * scale
    await page.mouse.move(sx, sy)
    await page.mouse.down()
    await page.mouse.move(sx + 30 * scale, sy, { steps: 4 })
    await page.mouse.move(sx + 60 * scale, sy, { steps: 4 })
    await page.mouse.up()
    expect(box.width).toBeGreaterThan(0)
    await expect
      .poll(async () => (await layers()).map((l) => l.x - before.find((b) => b.id === l.id)!.x))
      .toEqual([expect.any(Number), expect.any(Number), expect.any(Number)])
    const moved = (await layers()).map((l, i) => l.x - before[i]!.x)
    expect(new Set(moved).size).toBe(1)
    expect(moved[0]).not.toBe(0)

    await blurInputs(page)
    const at = (await layers()).map((l) => l.y)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect.poll(async () => (await layers()).map((l) => l.y)).toEqual(at.map((y) => y + 2))

    await page.getByTestId('multi-distribute-x').click()
    const xs = (await layers()).map((l) => l.x).sort((a, b) => a - b)
    const w = (await layers())[0]!.width
    expect(Math.abs(xs[1]! - xs[0]! - (xs[2]! - xs[1]!))).toBeLessThanOrEqual(1)
    expect(w).toBeGreaterThan(0)
  })

  it('copy and paste: same canvas steps over the original; another canvas size scales', async () => {
    await blurInputs(page)
    await page.keyboard.press('Control+a')
    await page.getByTestId('multi-layer-props').filter({ hasText: '3 layers selected' }).waitFor()
    await page.keyboard.press('Control+c')
    await page.getByTestId('toast').filter({ hasText: 'Copied 3 layers' }).waitFor()
    const original = await layers()
    await page.keyboard.press('Control+v')
    await expect.poll(async () => (await layers()).length).toBe(6)
    const pasted = (await layers()).slice(3)
    // Stepped 24 px, kept inside the canvas.
    expect(pasted.map((l) => l.x)).toEqual(original.map((l) => Math.min(l.x + 24, 1080 - l.width)))
    await page.keyboard.press('Delete')
    await expect.poll(async () => (await layers()).length).toBe(3)

    // A 16:9 canvas: the same layers come in scaled to fit, inside the canvas.
    const fontBefore = original[0]!.fontSize!
    await setCanvas(page, '16:9')
    await blurInputs(page)
    await page.keyboard.press('Control+v')
    await expect.poll(async () => (await layers()).length).toBe(6)
    const p = await project()
    const scaled = p.layers.slice(3)
    expect(scaled[0]!.fontSize).toBeLessThan(fontBefore)
    for (const l of scaled) {
      expect(l.x).toBeGreaterThanOrEqual(0)
      expect(l.x + l.width).toBeLessThanOrEqual(p.canvas.width)
    }
    await page.keyboard.press('Delete')
    await setCanvas(page, '9:16')
  })
})

describe('Text styles, zoom, guides and playback', () => {
  it('apply a built-in style, save a look and apply it to several', async () => {
    await page
      .getByTestId('layer-row')
      .nth(0)
      .click({ position: { x: 40, y: 16 } })
    await page.getByTestId('text-styles').getByTestId('text-style').filter({ hasText: 'Pill' }).click()
    const id = (await layers()).at(-1)!.id
    await expect.poll(async () => Boolean((await layers()).find((l) => l.id === id)!.box)).toBe(true)
    await page.getByTestId('text-style-save').click()
    await page.getByTestId('text-style-name').fill('My pill')
    await page.getByTestId('text-style-confirm').click()
    await page.getByTestId('toast').filter({ hasText: 'Saved the style “My pill”' }).waitFor()
    await page.getByTestId('text-style').filter({ hasText: 'My pill' }).waitFor()

    await blurInputs(page)
    await page.keyboard.press('Control+a')
    await page
      .getByTestId('multi-layer-props')
      .getByTestId('text-style')
      .filter({ hasText: 'My pill' })
      .click()
    await expect.poll(async () => (await layers()).every((l) => Boolean(l.box))).toBe(true)
    await shot('styles')
  })

  it('zoom in and back to fit; safe area preset; J/K/L and speed', async () => {
    const fit = await stageScale(page)
    await page.getByTestId('stage-zoom-in').click()
    await page.getByTestId('stage-zoom-in').click()
    await expect.poll(() => stageScale(page)).toBeCloseTo(fit * 1.5625, 3)
    await page.getByTestId('stage-zoom-fit').click()
    await expect.poll(() => stageScale(page)).toBeCloseTo(fit, 5)

    await page.keyboard.press('Escape')
    await page.getByTestId('safe-area-toggle').click()
    await page.getByTestId('safe-preset').selectOption('meta')
    await expect.poll(async () => (await project()).canvas.safeArea.top).toBe(Math.round(0.14 * 1920))

    await blurInputs(page)
    await page.keyboard.press('l')
    await expect
      .poll(() =>
        page.evaluate(() => !document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!.paused),
      )
      .toBe(true)
    await page.keyboard.press('l')
    await expect.poll(() => page.getByTestId('playback-rate').inputValue()).toBe('1.5')
    await page.keyboard.press('k')
    await expect
      .poll(() =>
        page.evaluate(() => document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')!.paused),
      )
      .toBe(true)
    await page.getByTestId('playback-rate').selectOption('1')
  })

  it('the filmstrip follows the timeline zoom', async () => {
    const step = async () => Number(await page.getByTestId('filmstrip').getAttribute('data-step'))
    const fit = await step()
    await page.getByRole('button', { name: 'Zoom in (Ctrl+wheel)' }).click()
    await page.getByRole('button', { name: 'Zoom in (Ctrl+wheel)' }).click()
    await expect.poll(step).toBeLessThan(fit)
    expect(await page.locator('[data-testid=filmstrip] > div').count()).toBeLessThanOrEqual(120)
    expect(errors).toEqual([])
  })
})

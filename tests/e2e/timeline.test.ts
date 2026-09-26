import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixture } from '../engine/helpers'
import { blurInputs, importVideo, launchApp, screenshotDir, type AppHandle } from './app'

let h: AppHandle
let page: Page

beforeAll(async () => {
  h = await launchApp()
  page = h.page
  await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
})
afterAll(() => h?.close())

const splits = () =>
  page.evaluate(
    () => (window as unknown as { __reel: { project: () => { splits: number[] } } }).__reel.project().splits,
  )
const markerFrames = async () =>
  await page
    .getByTestId('split-marker')
    .evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-frame'))))
const exportNumbers = () => page.getByTestId('part-export-number').allTextContents()
const frame = async () => Number(await page.getByTestId('frame-field').inputValue())

async function goToFrame(f: number): Promise<void> {
  const field = page.getByTestId('frame-field')
  await field.click()
  await field.fill(String(f))
  await field.press('Enter')
  await blurInputs(page)
  await expect.poll(frame).toBe(f)
}

describe('Phase 4: timeline and parts in the real app', () => {
  it('splits at the playhead with S', async () => {
    await goToFrame(300)
    await page.keyboard.press('s')
    await expect.poll(markerFrames).toEqual([300])
    await expect.poll(() => page.getByTestId('part-card').count()).toBe(2)
    expect(await page.getByTestId('part-count').textContent()).toBe('2 parts')
  })

  it('refuses a duplicate or too-short split with a message', async () => {
    await page.keyboard.press('s')
    await expect.poll(() => page.getByTestId('toast').textContent()).toBe('There is already a split here')
    await goToFrame(310)
    await page.keyboard.press('s')
    await expect
      .poll(() => page.getByTestId('toast').textContent())
      .toBe('Parts must be at least 1 second long')
    expect(await splits()).toEqual([300])
  })

  it('numbers parts and renumbers when one is excluded (fix P2)', async () => {
    await goToFrame(600)
    await page.getByTestId('split-button').click()
    await expect.poll(splits).toEqual([300, 600])
    expect(await exportNumbers()).toEqual(['1/3', '2/3', '3/3'])
    await page.getByTestId('part-exclude').nth(1).click()
    await expect.poll(exportNumbers).toEqual(['1/2', 'skip', '2/2'])
    await page.getByTestId('part-exclude').nth(1).click()
    await expect.poll(exportNumbers).toEqual(['1/3', '2/3', '3/3'])
  })

  it('resolves {part}/{total} for the part under the playhead', async () => {
    const overlay = page.getByTestId('overlay-canvas')
    await goToFrame(10)
    await expect.poll(() => overlay.getAttribute('data-part')).toBe('1')
    await goToFrame(450)
    await expect.poll(() => overlay.getAttribute('data-part')).toBe('2')
    await goToFrame(700)
    await expect.poll(() => overlay.getAttribute('data-part')).toBe('3')
    expect(await overlay.getAttribute('data-total')).toBe('3')
  })

  it('jumps between splits with [ and ]', async () => {
    await goToFrame(0)
    await page.keyboard.press(']')
    await expect.poll(frame).toBe(300)
    await page.keyboard.press(']')
    await expect.poll(frame).toBe(600)
    await page.keyboard.press('[')
    await expect.poll(frame).toBe(300)
  })

  it('drags a split marker as one undo step, keeping it on whole frames', async () => {
    const marker = page.locator('[data-testid=split-marker][data-frame="600"]')
    const box = (await marker.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 6 })
    await page.mouse.up()
    const moved = await splits()
    expect(moved[0]).toBe(300)
    expect(moved[1]).toBeGreaterThan(600)
    expect(Number.isInteger(moved[1])).toBe(true)
    await blurInputs(page)
    await page.keyboard.press('Control+z')
    await expect.poll(splits).toEqual([300, 600])
  })

  it('removes a split by double-click and with Delete', async () => {
    await page.locator('[data-testid=split-marker][data-frame="600"]').dblclick()
    await expect.poll(splits).toEqual([300])
    await page.locator('[data-testid=split-marker][data-frame="300"]').click()
    await page.keyboard.press('Delete')
    await expect.poll(splits).toEqual([])
    await page.keyboard.press('Control+z')
    await expect.poll(splits).toEqual([300])
  })

  it('auto-splits every 10 s after confirming replacement', async () => {
    await page.getByTestId('auto-split-button').click()
    await page.getByTestId('auto-split-seconds').fill('10')
    await page.getByTestId('auto-split-apply').click()
    await page.getByTestId('auto-split-confirm').click()
    // round(10 × 29.97) = 300, round(20 × 29.97) = 599; the rest (300 frames) is a full part.
    await expect.poll(splits).toEqual([300, 599])
    expect(await exportNumbers()).toEqual(['1/3', '2/3', '3/3'])
  })

  it('flags parts longer than the max length', async () => {
    await page.getByTestId('max-part-seconds').fill('10')
    await blurInputs(page)
    // Durations: 10.010 s, 9.977 s, 10.010 s.
    const over = await page
      .getByTestId('part-block')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-over')))
    expect(over).toEqual(['true', 'false', 'true'])
  })

  it('shows a thumbnail on every part card', async () => {
    await expect
      .poll(
        () =>
          page
            .getByTestId('part-card')
            .locator('img')
            .evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).src.slice(0, 22))),
        {
          timeout: 20_000,
        },
      )
      .toEqual(['data:image/jpeg;base64', 'data:image/jpeg;base64', 'data:image/jpeg;base64'])
  })

  it('zooms with Ctrl+wheel and seeks by clicking the ruler', async () => {
    const track = page.getByTestId('timeline-track')
    const box = (await track.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + 10)
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, -600)
    await page.keyboard.up('Control')
    await expect.poll(() => track.evaluate((el) => el.scrollWidth > el.clientWidth * 2)).toBe(true)
    await page.getByRole('button', { name: 'Fit whole video' }).click()
    await expect.poll(() => track.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)

    // Click at ~75% of the track width: frame ≈ 0.75 × 898.
    await page.mouse.click(box.x + 12 + (box.width - 24) * 0.75, box.y + 8)
    await expect.poll(frame).toBeGreaterThan(640)
    expect(await frame()).toBeLessThan(700)
    const dir = screenshotDir()
    if (dir) await page.screenshot({ path: join(dir, 'phase4-timeline.png') })
  })
})

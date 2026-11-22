import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixture } from '../engine/helpers'
import { blurInputs, importVideo, launchApp, type AppHandle } from './app'

// 0.6.3: the Meta app set-up guide, friendlier Settings, editable templates and hashtag sets, and
// Studio's align buttons, one-step nudges, tokens at the cursor, colours with transparency and Hindi
// text (mock Meta: credentials go to a test file, never the keyring).
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `s063-${name}.png`) })
}

const call = <T>(method: string, params: unknown = {}) =>
  page.evaluate(
    ([m, p]) =>
      (
        window as unknown as { reel: { publishing: { call: (m: string, p: unknown) => Promise<unknown> } } }
      ).reel.publishing.call(m as string, p) as Promise<unknown>,
    [method, params] as const,
  ) as Promise<T>
interface Layer {
  x: number
  y: number
  width: number
  height: number
  text?: string
  color?: string
}
const project = () =>
  page.evaluate(() =>
    (
      window as unknown as {
        __reel: { project: () => { canvas: { width: number; height: number }; layers: Layer[] } }
      }
    ).__reel.project(),
  )

beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' } })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
})
afterAll(async () => {
  await h?.close()
})

describe('Publish: set-up and Settings', () => {
  it('guides the Meta app set-up on the Facebook screen, and saves the app there', async () => {
    await call('updateSettings', { values: { FACEBOOK_APP_ID: '' }, appSecret: '' })
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-facebook').click()
    await page.getByTestId('meta-app-setup').waitFor()
    expect(await page.getByTestId('meta-redirect').textContent()).toMatch(
      /^http:\/\/localhost:\d+\/callback$/,
    )
    await shot('meta-setup')
    await page.getByTestId('meta-app-id').fill('2222')
    await page.getByTestId('meta-app-secret').fill('test-secret')
    await page.getByTestId('meta-app-save').click()
    await page.getByTestId('meta-app-setup').waitFor({ state: 'detached', timeout: 10_000 })
  })

  it('Settings: sections, advanced folded away, errors under the field, posting times as chips', async () => {
    await page.getByTestId('publish-nav-settings').click()
    expect(await page.getByTestId('setting-GRAPH_API_VERSION').isVisible()).toBe(false)
    await page.getByTestId('settings-advanced').locator('summary').click()
    expect(await page.getByTestId('setting-GRAPH_API_VERSION').isVisible()).toBe(true)

    await page.getByTestId('setting-QUOTA_PER_24H').fill('lots')
    await page.getByTestId('settings-save').click()
    await expect
      .poll(() => page.getByTestId('setting-field-QUOTA_PER_24H').getByRole('alert').count())
      .toBe(1)
    await page.getByTestId('setting-field-QUOTA_PER_24H').getByRole('button', { name: 'Reset' }).click()
    expect(await page.getByTestId('setting-QUOTA_PER_24H').inputValue()).toBe('')

    // The default slots show as chips; adding one makes the list yours.
    const slots = page.getByTestId('setting-REEL_SLOTS')
    expect(await slots.getByTestId('slot-chip').count()).toBe(3)
    await slots.getByTestId('slot-new').fill('21:30')
    await slots.getByTestId('slot-add').click()
    await expect.poll(() => slots.getByTestId('slot-chip').count()).toBe(4)
    await page.getByTestId('settings-save').click()
    await expect
      .poll(async () => (await call<{ values: Record<string, string> }>('settings', {})).values.REEL_SLOTS)
      .toBe('09:00,14:00,20:00,21:30')
    await shot('settings')
  })

  it('caption templates and hashtag sets can be edited, with a preview', async () => {
    await page.getByTestId('template-name').fill('Episode')
    await page.getByTestId('template-caption').fill('Kismat Ki Aankh · Episode {n}/{total}')
    expect(await page.getByTestId('template-preview').textContent()).toBe('Kismat Ki Aankh · Episode 7/49')
    await page.getByTestId('template-tags').fill('#story #hindi')
    await page.getByTestId('template-save').click()
    await page.getByTestId('caption-templates').getByText('Kismat Ki Aankh · Episode {n}/{total}').waitFor()
    await page.getByTestId('template-edit').first().click()
    await page.getByTestId('template-caption').fill('Kismat Ki Aankh | Part: {part}')
    await page.getByTestId('template-save').click()
    await expect
      .poll(
        async () => (await call<Array<{ caption: string; hashtags: string[] }>>('captionTemplates', {}))[0],
      )
      .toEqual(
        expect.objectContaining({ caption: 'Kismat Ki Aankh | Part: {part}', hashtags: ['story', 'hindi'] }),
      )

    await page.getByTestId('hashtag-set-name').fill('Hindi')
    await page.getByTestId('hashtag-set-tags').fill('#hindi #kahani')
    await page.getByTestId('hashtag-set-save').click()
    await page.getByTestId('hashtag-set-edit').first().click()
    await page.getByTestId('hashtag-set-tags').fill('#hindi #kahani #story')
    await page.getByTestId('hashtag-set-save').click()
    await expect
      .poll(async () => (await call<Array<{ hashtags: string[] }>>('hashtagSets', {}))[0]?.hashtags)
      .toEqual(['hindi', 'kahani', 'story'])
  })
})

describe('Studio', () => {
  it('a text layer: centred by one click', async () => {
    await page.getByTestId('mode-studio').click()
    await importVideo(h, fixture('burned_1080p2997.mp4'), '899')
    await page.getByRole('button', { name: 'Text', exact: true }).click()
    await page.getByTestId('align-both').click()
    const p = await project()
    const l = p.layers[0]!
    expect(Math.abs(l.x + l.width / 2 - p.canvas.width / 2)).toBeLessThanOrEqual(1)
    expect(Math.abs(l.y + l.height / 2 - p.canvas.height / 2)).toBeLessThanOrEqual(1)
  })

  it('arrow nudges are one undo step', async () => {
    const before = (await project()).layers[0]!
    await blurInputs(page)
    for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight')
    await expect.poll(async () => (await project()).layers[0]!.x).toBe(before.x + 8)
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await project()).layers[0]!.x).toBe(before.x)
  })

  it('tokens go in at the cursor', async () => {
    const input = page.getByTestId('text-input')
    await input.fill('Part / today')
    await input.focus()
    await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 5))
    await page.getByRole('button', { name: '{part}', exact: true }).click()
    await expect.poll(async () => (await project()).layers[0]!.text).toBe('Part {part}/ today')
  })

  it('colours keep their transparency', async () => {
    await page.getByTestId('text-color').fill('#FF000080')
    await blurInputs(page)
    await expect.poll(async () => (await project()).layers[0]!.color).toBe('#FF000080')
    expect(Number(await page.getByTestId('text-color-alpha').inputValue())).toBe(50)
  })

  it('Hindi text: letter spacing set aside, and a hint about fonts without Hindi letters', async () => {
    await page.getByTestId('text-input').fill('किस्मत की आँख')
    await page.getByTestId('font-family').selectOption('Anton')
    await page.getByTestId('script-hint').waitFor()
    await page.getByTestId('font-family').selectOption('Poppins')
    await page.getByTestId('script-hint').waitFor({ state: 'detached' })
    await shot('hindi')
    expect(errors).toEqual([])
  })
})

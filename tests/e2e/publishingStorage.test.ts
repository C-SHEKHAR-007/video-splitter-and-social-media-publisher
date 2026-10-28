import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MOCK_AZURE } from '../../electron/publisher/app/mock-azure'
import { launchApp, type AppHandle } from './app'

// Instagram through the Facebook Page, with Azure video storage set up from the Instagram screen so
// Reels over 90 s can go by link (mock Meta + mock Azure). Posting itself is covered by
// tests/publisher/app/instagram-storage.test.ts; this walks the screens.
let h: AppHandle
let page: Page
const errors: string[] = []
const shots = process.env['REEL_SCREENSHOT_DIR']
const shot = async (name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `storage-${name}.png`) })
}

beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' } })
  page = h.page
  page.on('pageerror', (err) => errors.push(String(err.stack)))
})
afterAll(async () => {
  await h?.close()
})

const autoScheduleNote = async () => {
  await page.getByTestId('instagram-auto-schedule').click()
  const text = (await page.getByTestId('instagram-schedule').textContent()) ?? ''
  await page.keyboard.press('Escape')
  return text
}

describe('Video storage for long Instagram Reels (Page login, Azure)', () => {
  it('connects Instagram through the Page; storage is offered as optional, the limit is 90 s', async () => {
    await page.getByTestId('mode-publish').click()
    await page.getByTestId('publish-nav-facebook').click()
    await page.getByTestId('connect-facebook').click()
    await page.getByTestId('facebook-card').filter({ hasText: 'Mock Page' }).waitFor({ timeout: 20_000 })
    await page.getByTestId('publish-nav-instagram').click()
    await page.getByTestId('link-instagram-page').click()
    await page.getByTestId('instagram-card').filter({ hasText: 'mock.reels' }).waitFor({ timeout: 15_000 })
    // The screen switches to its connected layout by itself (Auto-schedule, Run now).
    await page.getByTestId('instagram-auto-schedule').waitFor({ timeout: 10_000 })

    await page.getByTestId('ig-storage').filter({ hasText: 'optional' }).waitFor()
    expect(await page.getByTestId('ig-storage').textContent()).toContain(
      'Video storage (for Reels over 90 s)',
    )
    expect(await autoScheduleNote()).toContain('Videos over 90 s can’t go to Instagram (set up video storage')
    await shot('offered')
  })

  it('sets up Azure, tests it, and the Instagram limit becomes 15 minutes', async () => {
    await page.getByTestId('storage-setup').click()
    await page.getByRole('button', { name: 'Azure Blob Storage' }).click()
    await page.getByTestId('storage-azureConnectionString').fill(MOCK_AZURE.connectionString)
    await page.getByTestId('storage-azureContainer').fill('inspection-audit-files')
    await shot('form')
    await page.getByTestId('storage-save').click()
    await page.getByTestId('ig-storage').filter({ hasText: 'ready' }).waitFor()
    expect(await page.getByTestId('storage-where').textContent()).toBe(
      'inspection-audit-files/reel-studio · mockreel.blob.core.windows.net',
    )
    // The connection string never comes back to the screen.
    expect(await page.content()).not.toContain(MOCK_AZURE.key)
    await page.getByTestId('storage-test').click()
    await page.getByTestId('storage-result').filter({ hasText: 'Works' }).waitFor({ timeout: 15_000 })
    await page.getByTestId('storage-usage').filter({ hasText: 'Nothing of Reel Studio’s' }).waitFor()
    await shot('ready')

    expect(await autoScheduleNote()).toContain('Videos over 15 min can’t go to Instagram.')
  })

  it('editing keeps the saved connection string unless a new one is pasted', async () => {
    await page.getByTestId('storage-edit').click()
    expect(await page.getByTestId('storage-azureConnectionString').inputValue()).toBe('')
    expect(await page.getByTestId('storage-azureConnectionString').getAttribute('placeholder')).toContain(
      'saved in the keyring (account mockreel)',
    )
    await page.getByTestId('storage-save').click()
    await page.getByTestId('ig-storage').filter({ hasText: 'ready' }).waitFor()
    await page.getByTestId('storage-test').click()
    await page.getByTestId('storage-result').filter({ hasText: 'Works' }).waitFor({ timeout: 15_000 })
    expect(errors).toEqual([])
  })
})

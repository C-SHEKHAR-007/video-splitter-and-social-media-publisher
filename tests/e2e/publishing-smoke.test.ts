import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Overview } from '@shared/publishing'
import { launchApp, type AppHandle } from './app'

let h: AppHandle
beforeAll(async () => {
  h = await launchApp({ env: { REEL_MOCK_META: '1' } })
})
afterAll(async () => {
  await h?.close()
})

describe('publisher process', () => {
  it('starts with the app and answers the window', async () => {
    const overview = await h.page.evaluate(
      () =>
        (
          window as unknown as { reel: { publishing: { call: (m: string, p: unknown) => Promise<unknown> } } }
        ).reel.publishing.call('overview', {}) as Promise<Overview>,
    )
    expect(overview.total).toBe(0)
    expect(overview.setUp).toBe(false)
  })
})

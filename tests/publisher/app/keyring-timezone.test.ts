import { afterEach, describe, expect, it } from 'vitest'
import {
  KeyringFirstTokenStore,
  MemoryTokenStore,
} from '../../../electron/publisher/core/facebook/token-store.js'
import { systemTimezone } from '../../../electron/publisher/core/utils/timezone.js'
import { makeService } from './service-helpers.js'

let ctx: ReturnType<typeof makeService>
afterEach(() => ctx.cleanup())

describe('a locked keyring with a connected Page', () => {
  it('is told once and shown as locked (not as a missing login); opens again by itself', async () => {
    ctx = makeService()
    await ctx.connect()
    // The app starts again while the keyring (here: the same in-memory store) is locked.
    let locked = true
    let now = 0
    const keychain = {
      kind: 'keychain' as const,
      get: (k: never) => {
        if (locked) throw new Error('locked')
        return ctx.store.get(k)
      },
      set: (k: never, v: string) => {
        if (locked) throw new Error('locked')
        ctx.store.set(k, v)
      },
      delete: (k: never) => ctx.store.delete(k),
    }
    const pageId = (await ctx.call('accounts', {})).facebook.pageId!
    const file = new MemoryTokenStore()
    const tokenStore = new KeyringFirstTokenStore(file, {
      keychain,
      available: () => true,
      connected: () => [`page:${pageId}`],
      now: () => now,
    })
    await ctx.restart({ tokenStore })
    expect((await ctx.call('accounts', {})).facebook).toMatchObject({ connected: false, keyringLocked: true })
    const titles = (await ctx.call('overview', {})).attention.map((a) => a.title)
    expect(titles).toContain('Your system keyring is locked')
    expect(titles).not.toContain('The Page token is missing')
    await ctx.service.scheduler.tick()
    await ctx.service.scheduler.tick()
    expect(ctx.events.filter((e) => e.type === 'notify' && /keyring/.test(e.title))).toHaveLength(1)
    await expect(
      ctx.call('updateSettings', { values: { MAX_RETRIES: '7' }, appSecret: 'x' }),
    ).rejects.toThrow(/keyring/)
    expect(file.get('app-secret')).toBeUndefined()
    expect((await ctx.call('settings', {})).values.MAX_RETRIES).not.toBe('7')

    locked = false
    now = 3_600_000
    expect((await ctx.call('accounts', {})).facebook).toMatchObject({
      connected: true,
      keyringLocked: false,
      appConfigured: true,
    })
  })
})

describe('the timezone posts are timed in', () => {
  const zone = async () => (await ctx.call('settings', {})).values.TIMEZONE
  it('new data starts in this computer’s timezone, and "use the default" means it too', async () => {
    ctx = makeService()
    expect(await zone()).toBe(systemTimezone())
    await ctx.call('updateSettings', { values: { TIMEZONE: 'Europe/London' } })
    await ctx.restart()
    expect(await zone()).toBe('Europe/London')
    await ctx.call('updateSettings', { values: { TIMEZONE: '' } })
    await ctx.restart()
    expect(await zone()).toBe(systemTimezone())
  })

  it('data from before 1.0.1 (no timezone saved) keeps the one its plans were made in', async () => {
    const before = process.env['TZ']
    process.env['TZ'] = 'America/New_York'
    try {
      ctx = makeService()
      expect(await zone()).toBe('America/New_York')
      ctx.pub.handle.sqlite.prepare("DELETE FROM settings WHERE key = 'TIMEZONE'").run()
      await ctx.restart()
      expect(await zone()).toBe('Asia/Kolkata')
      expect(ctx.pub.config().publishing.timezone).toBe('Asia/Kolkata')
    } finally {
      if (before === undefined) delete process.env['TZ']
      else process.env['TZ'] = before
    }
  })
})

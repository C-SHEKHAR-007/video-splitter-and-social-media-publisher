import { describe, expect, it } from 'vitest'
import {
  IGNORED_SETTINGS,
  parseConfig,
  SECRET_SETTINGS,
  SETTING_KEYS,
  validateSettings,
} from '../../../electron/publisher/core/config/env.js'
import { publishingPaths } from '../../../electron/publisher/core/config/paths.js'
import { ConfigError } from '../../../electron/publisher/core/utils/errors.js'

describe('parseConfig', () => {
  it('applies defaults for an empty environment', () => {
    const c = parseConfig({})
    expect(c.facebook.graphApiVersion).toBe('v26.0')
    expect(c.publishing).toEqual({
      quotaPer24h: 25,
      reelMaxDurationS: 90,
      slots: { REEL: ['09:00', '14:00', '20:00'], VIDEO: ['12:00', '18:00'] },
      maxRetries: 3,
      concurrency: 1,
      dailyUploadLimit: 25,
      minUploadGapSeconds: 120,
      workerIntervalSeconds: 30,
      timezone: 'Asia/Kolkata',
    })
    expect(c.ai.ollamaModel).toBe('qwen3:8b')
    expect(c.instagram).toEqual({ dailyLimit: 25, prepareHours: 3, catchupGraceMinutes: 30 })
    expect(c.databaseUrl).toBe('./data/reels.db')
  })

  it('treats empty strings as unset', () => {
    const c = parseConfig({ FACEBOOK_APP_ID: '', FACEBOOK_PAGE_ID: '  ', QUOTA_PER_24H: '' })
    expect(c.facebook.appId).toBeUndefined()
    expect(c.facebook.pageId).toBeUndefined()
    expect(c.publishing.quotaPer24h).toBe(25)
  })

  it('parses slot lists and "none"', () => {
    const c = parseConfig({ REEL_SLOTS: '20:00, 9:30', VIDEO_SLOTS: 'none' })
    expect(c.publishing.slots).toEqual({ REEL: ['09:30', '20:00'], VIDEO: [] })
  })

  it('coerces numbers and strips trailing slash from Ollama URL', () => {
    const c = parseConfig({ QUOTA_PER_24H: '10', OLLAMA_BASE_URL: 'http://host:11434/' })
    expect(c.publishing.quotaPer24h).toBe(10)
    expect(c.ai.ollamaBaseUrl).toBe('http://host:11434')
  })

  it.each([
    [{ TIMEZONE: 'Mars/Olympus' }, 'TIMEZONE'],
    [{ QUOTA_PER_24H: '31' }, 'QUOTA_PER_24H'],
    [{ QUOTA_PER_24H: 'abc' }, 'QUOTA_PER_24H'],
    [{ GRAPH_API_VERSION: '26' }, 'GRAPH_API_VERSION'],
    [{ FACEBOOK_PAGE_ID: 'my-page' }, 'FACEBOOK_PAGE_ID'],
    [{ LOG_LEVEL: 'verbose' }, 'LOG_LEVEL'],
    [{ REEL_SLOTS: '9am' }, 'REEL_SLOTS'],
    [{ VIDEO_SLOTS: '25:00' }, 'VIDEO_SLOTS'],
  ])('rejects invalid %o', (env, key) => {
    expect(() => parseConfig(env)).toThrow(ConfigError)
    try {
      parseConfig(env)
    } catch (err) {
      expect((err as ConfigError).issues.join()).toContain(key)
    }
  })
})

describe('app settings', () => {
  it('validates candidate settings without throwing', () => {
    expect(validateSettings({ TIMEZONE: 'Asia/Kolkata', REEL_SLOTS: '17:00,18:00' })).toEqual([])
    expect(validateSettings({ TIMEZONE: 'Mars/Base', DAILY_UPLOAD_LIMIT: '0' })).toHaveLength(2)
  })

  it('has the catch-up grace and autopilot, off by default', () => {
    const c = parseConfig({})
    expect(c.instagram.catchupGraceMinutes).toBe(30)
    expect(c.autopilot).toBe(false)
    expect(parseConfig({ AUTOPILOT: 'on', CATCHUP_GRACE_MINUTES: '45' })).toMatchObject({
      autopilot: true,
      instagram: { catchupGraceMinutes: 45 },
    })
  })

  it('lists every key, keeps secrets apart and ignores reel-cli-only ones', () => {
    expect(SETTING_KEYS).toContain('REEL_SLOTS')
    expect(SECRET_SETTINGS).toEqual(['FACEBOOK_APP_SECRET', 'FACEBOOK_PAGE_ACCESS_TOKEN'])
    expect(IGNORED_SETTINGS).toEqual(['DATABASE_URL'])
  })
})

describe('publishingPaths', () => {
  it('keeps everything under <workspace>/publishing', () => {
    const p = publishingPaths('/home/u/Videos/Reel Studio')
    expect(p.root).toBe('/home/u/Videos/Reel Studio/publishing')
    expect(p.db).toBe('/home/u/Videos/Reel Studio/publishing/publishing.db')
    expect(p.normalized).toBe('/home/u/Videos/Reel Studio/publishing/media/normalized')
    expect(p.logFile).toBe('/home/u/Videos/Reel Studio/publishing/logs/publisher.log')
  })
})

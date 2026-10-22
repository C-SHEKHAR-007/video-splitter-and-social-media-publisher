import { describe, expect, it } from 'vitest'
import {
  AfterExportSchema,
  DEFAULT_AFTER_EXPORT,
  parseCall,
  PUBLISHING_CALLS,
  PUBLISHING_SETTING_KEYS,
} from '@shared/publishing'
import { fromLocalInput, projectRel, relative, toLocalInput } from '@/components/Publish/format'

describe('publishing protocol', () => {
  it('accepts known calls and validates their parameters', () => {
    expect(parseCall({ method: 'getVideo', params: { id: 3 } })).toEqual({
      method: 'getVideo',
      params: { id: 3 },
    })
    expect(parseCall({ method: 'overview' })).toEqual({ method: 'overview', params: {} })
    expect(() => parseCall({ method: 'getVideo', params: { id: -1 } })).toThrow()
    expect(() => parseCall({ method: 'dropTables', params: {} })).toThrow(/Unknown publishing call/)
    expect(() => parseCall({ method: 'publish', params: { idempotencyKey: 'short' } })).toThrow()
  })

  it('never lets the window pass a token or a database path in settings', () => {
    expect(PUBLISHING_SETTING_KEYS).not.toContain('FACEBOOK_PAGE_ACCESS_TOKEN')
    expect(PUBLISHING_SETTING_KEYS).not.toContain('FACEBOOK_APP_SECRET')
    expect(PUBLISHING_SETTING_KEYS).not.toContain('DATABASE_URL')
    expect(Object.keys(PUBLISHING_CALLS.updateSettings.shape)).toEqual(['values', 'appSecret'])
  })

  it('keeps “After export” off by default and validates it', () => {
    expect(DEFAULT_AFTER_EXPORT.enabled).toBe(false)
    expect(AfterExportSchema.parse(DEFAULT_AFTER_EXPORT)).toEqual(DEFAULT_AFTER_EXPORT)
    expect(() => AfterExportSchema.parse({ ...DEFAULT_AFTER_EXPORT, schedule: 'yesterday' })).toThrow()
    expect(() =>
      AfterExportSchema.parse({
        ...DEFAULT_AFTER_EXPORT,
        hashtags: Array.from({ length: 31 }, (_, i) => `t${i}`),
      }),
    ).toThrow()
  })
})

describe('publishing helpers in the window', () => {
  it('maps a project folder to the workspace-relative link the publisher stores', () => {
    expect(projectRel('/ws/projects/Morning', '/ws')).toBe('projects/Morning')
    expect(projectRel('/elsewhere/Morning', '/ws')).toBeNull()
    expect(projectRel(null, '/ws')).toBeNull()
  })

  it('round-trips local date-time inputs', () => {
    const iso = new Date(2026, 9, 21, 14, 30).toISOString()
    expect(fromLocalInput(toLocalInput(iso))).toBe(iso)
    expect(fromLocalInput('')).toBeNull()
  })

  it('says when, relatively', () => {
    const now = Date.parse('2026-10-21T10:00:00Z')
    expect(relative('2026-10-21T10:30:00Z', now)).toBe('in 30 min')
    expect(relative('2026-10-21T07:00:00Z', now)).toBe('3 h ago')
    expect(relative('2026-10-25T10:00:00Z', now)).toBe('in 4 days')
  })
})

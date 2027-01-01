import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canCaption, type Overview, type PublishingEvent, type VideoSummary } from '@shared/publishing'
import { overLimit, planEdits } from '@shared/captionEdits'
import { overdueLabel, pastTime, retryText, toLocalInput, typedTime } from '@/components/Publish/format'

const { call, listeners } = vi.hoisted(() => ({
  call: vi.fn(),
  listeners: new Set<(e: unknown) => void>(),
}))
vi.mock('@/platform', () => ({
  platform: {
    publishing: {
      call,
      appSettings: async () => null,
      onEvent: (fn: (e: unknown) => void) => {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
      onOpen: () => () => undefined,
    },
  },
}))
import { wantedOnInstagram } from '@/components/Publish/undo'
import { connectPublishing, listVideosUpTo, usePublishStore } from '@/store/publishStore'

describe('a date typed into a field', () => {
  it('keeps a year being typed, in four digits, without changing the time', () => {
    // Typing "2027" passes through the years 2, 20 and 202.
    expect(toLocalInput(new Date('0002-01-20T15:30').toISOString())).toMatch(/^0002-01-20T/)
    for (const year of ['0002', '0020', '0202']) expect(typedTime(`${year}-01-20T15:30`)).toBeUndefined()
    expect(typedTime('2027-01-20T15:30')).toBe(new Date('2027-01-20T15:30').toISOString())
    expect(typedTime('')).toBeNull()
  })

  it('refuses a time that has passed', () => {
    const now = Date.parse('2027-01-01T10:00:00Z')
    expect(pastTime('Facebook', '2027-01-01T09:59:00Z', now)).toContain('Facebook')
    expect(pastTime('Facebook', '2027-01-01T10:01:00Z', now)).toBeNull()
    expect(pastTime('Facebook', null, now)).toBeNull()
  })
})

describe('what the screens say', () => {
  it('a late post is missed, or not confirmed when Facebook has it', () => {
    expect(overdueLabel('READY').label).toBe('Missed')
    expect(overdueLabel('SCHEDULED').label).toBe('Not confirmed')
  })

  it('Retry doesn’t promise Facebook posts go out by themselves with autopilot off', () => {
    expect(retryText('facebook', { reset: 2, lost: 0 }, false)).toContain('Publish plan')
    expect(retryText('facebook', { reset: 2, lost: 0 }, true)).toContain('next run')
    expect(retryText('instagram', { reset: 0, lost: 1 }, false)).toContain('may be live already')
    expect(retryText('instagram', { reset: 0, lost: 0 }, false)).toBe('None of them had failed')
  })

  it('a caption can change until it is posted everywhere it is going', () => {
    const v = (state: VideoSummary['state'], ig: string | null) =>
      canCaption({ state, instagram: ig ? { state: ig } : null } as unknown as VideoSummary)
    expect(v('READY', null)).toBe(true)
    expect(v('PUBLISHED', null)).toBe(false)
    expect(v('PUBLISHED', 'READY')).toBe(true)
    expect(v('SCHEDULED', 'PUBLISHED')).toBe(false)
  })

  it('names the videos an edit would push over a limit', () => {
    const video = { id: 1, filename: 'a_1.mp4', scheduledAt: null, source: null }
    const tags = Array.from({ length: 30 }, (_, i) => `t${i}`)
    const plan = planEdits(
      [
        { ...video, caption: 'x'.repeat(2195), hashtags: [] },
        { ...video, id: 2, caption: 'short', hashtags: tags },
        { ...video, id: 3, caption: 'short', hashtags: [] },
      ],
      { mode: 'append', text: 'one more line' },
      { mode: 'add', tags: ['extra'] },
    )
    expect(overLimit(plan.get(1)!)).toContain('2,200')
    expect(overLimit(plan.get(2)!)).toContain('30 hashtags')
    expect(overLimit(plan.get(3)!)).toBeNull()
  })
})

describe('the publishing store', () => {
  beforeEach(() => {
    call.mockReset()
    listeners.clear()
    vi.useRealTimers()
  })

  it('reads as many pages as a long list needs', async () => {
    const all = Array.from({ length: 1234 }, (_, i) => ({ id: i + 1 }))
    call.mockImplementation(async (_m: string, p: { cursor: number; limit: number }) => {
      if (p.limit > 500) throw new Error('limit: Too big')
      const end = p.cursor + p.limit
      return { items: all.slice(p.cursor, end), nextCursor: end < all.length ? end : null, total: 1234 }
    })
    expect((await listVideosUpTo({}, 600)).items).toHaveLength(600)
    expect((await listVideosUpTo({}, 5000)).items).toHaveLength(1234)
  })

  it('Auto-schedule’s "same times on Instagram" leaves out the ones set to stay off it', async () => {
    const plan = (action: string) => ({ action, scheduledAt: null })
    call.mockResolvedValue({
      items: [
        { id: 1, instagram: null },
        { id: 2, instagram: plan('SKIP') },
        { id: 3, instagram: plan('SCHEDULE') },
      ],
    })
    expect(await wantedOnInstagram([1, 2, 3])).toEqual([1, 3])
  })

  it('a background pass brings a missed post to Home and the lists, without reloading them each time', async () => {
    vi.useFakeTimers({ now: Date.parse('2027-01-01T10:00:00Z') })
    const scheduler = (lastRunAt: string) => ({ lastRunAt }) as Overview['scheduler']
    let attention: Overview['attention'] = []
    let lastRunAt = 'a'
    call.mockImplementation(async (m: string) =>
      m === 'overview'
        ? { attention, scheduler: scheduler(lastRunAt) }
        : m === 'accounts'
          ? { login: { state: 'idle' }, instagramLogin: { state: 'idle' }, instagram: { maxSeconds: 90 } }
          : [],
    )
    const off = connectPublishing()
    await vi.advanceTimersByTimeAsync(500)
    const reads = () => call.mock.calls.filter(([m]) => m === 'overview').length
    let id = 100
    const pass = async (at: string) => {
      lastRunAt = at
      const e = { id: ++id, at, type: 'scheduler', scheduler: scheduler(at) } as unknown as PublishingEvent
      for (const fn of listeners) fn(e)
      await vi.advanceTimersByTimeAsync(500)
    }
    const version = () => usePublishStore.getState().videosVersion
    const start = { reads: reads(), version: version() }

    await pass('b')
    expect([reads(), version()]).toEqual([start.reads + 1, start.version])
    // Passes every 5 s don't read it every 5 s.
    await pass('c')
    expect(reads()).toBe(start.reads + 1)

    attention = [
      { kind: 'facebook-overdue', severity: 'warn', title: '', detail: '', count: 1, videoIds: [7] },
    ]
    await vi.advanceTimersByTimeAsync(30_000)
    await pass('d')
    expect(usePublishStore.getState().overview!.attention).toHaveLength(1)
    expect(version()).toBe(start.version + 1)
    await vi.advanceTimersByTimeAsync(30_000)
    await pass('e')
    expect(version()).toBe(start.version + 1)
    off()
  })
})

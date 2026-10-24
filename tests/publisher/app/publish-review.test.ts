import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mediaInfo } from '../fixtures/factories.js'
import { makeService } from './service-helpers.js'

// The Publish tab with the videos people really add: 3-minute parts, no captions yet.
describe('publishing long videos without captions', () => {
  let ctx: ReturnType<typeof makeService>
  afterEach(async () => {
    await ctx.cleanup()
  })

  async function addLong(count: number, copy = true) {
    const dir = ctx.exportRun('Chef', 'run-1', count)
    const paths = Array.from({ length: count }, (_, i) => join(dir, `part-${i + 1}.mp4`))
    const { jobId } = await ctx.call('addVideos', { paths, copy })
    await ctx.pub.jobs.wait(jobId)
    return (await ctx.call('getJob', { id: jobId }))!
  }

  it('reports duplicates without copying them again', async () => {
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 180 }) })
    expect((await addLong(2)).result).toEqual({ added: 2, duplicates: 0, failed: 0 })
    const again = await addLong(2)
    expect(again.result).toEqual({ added: 0, duplicates: 2, failed: 0 })
    expect(again.events.some((e) => e.message.includes('already in the library as #1'))).toBe(true)
    expect(readdirSync(join(ctx.dir, 'library'))).toHaveLength(2)
  })

  it('posts a 3-minute video as a Facebook Reel when you choose it, with a warning', async () => {
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 180 }) })
    await addLong(1)
    const before = (await ctx.call('getVideo', { id: 1 }))!
    expect(before.target).toBe('VIDEO')
    expect(before.reelMaxDurationS).toBe(90)

    await ctx.call('updateVideo', { id: 1, version: before.version, patch: { publishTarget: 'REEL' } })
    const v = (await ctx.call('getVideo', { id: 1 }))!
    expect(v.target).toBe('REEL')
    expect(v.specOk).toBe(true)
    expect(v.specIssues).toContainEqual(
      expect.objectContaining({ code: 'DURATION_LONG_REEL', blocking: false }),
    )

    // Several at once too.
    await addLong(3)
    const bulk = await ctx.call('bulkUpdate', { ids: [2, 3], patch: { publishTarget: 'REEL' } })
    expect(bulk).toEqual({ updated: 2, skipped: [] })
  })

  it('re-decides Reel or Page video when the Reel max length changes, but not hand-picked ones', async () => {
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 180 }) })
    await addLong(2)
    const pinned = (await ctx.call('getVideo', { id: 2 }))!
    await ctx.call('updateVideo', { id: 2, version: pinned.version, patch: { publishTarget: 'REEL' } })

    await ctx.call('updateSettings', { values: { REEL_MAX_DURATION_S: '200' } })
    let items = (await ctx.call('listVideos', {})).items
    expect(items.map((v) => v.target)).toEqual(['REEL', 'REEL'])

    await ctx.call('updateSettings', { values: { REEL_MAX_DURATION_S: '60' } })
    items = (await ctx.call('listVideos', {})).items
    expect(items.find((v) => v.id === 1)?.target).toBe('VIDEO')
    expect(items.find((v) => v.id === 2)?.target).toBe('REEL')
  })

  it('says which videos are unplanned or have no caption, and why the plan leaves them out', async () => {
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 180 }) })
    await ctx.connect()
    await addLong(3)
    let attention = (await ctx.call('overview', {})).attention
    expect(attention.find((a) => a.kind === 'unplanned')?.count).toBe(3)

    const preview = await ctx.call('schedulePreview', { ids: [1, 2] })
    expect(preview.rows.map((r) => [r.hasCaption, r.instagramOk])).toEqual([
      [false, false],
      [false, false],
    ])
    await ctx.call('scheduleApply', { ids: [1, 2] })
    expect((await ctx.call('schedulePreview', { ids: [1, 2] })).alreadyPlanned).toBe(2)

    attention = (await ctx.call('overview', {})).attention
    expect(attention.find((a) => a.kind === 'no-caption')?.videoIds).toEqual([1, 2])
    expect(attention.find((a) => a.kind === 'unplanned')?.count).toBe(1)
    // Not counted as "ready to send": Facebook would refuse them.
    expect(attention.some((a) => a.kind === 'facebook-pending')).toBe(false)

    const plan = await ctx.call('publishPreview', { ids: [1, 2, 3] })
    expect(plan.submits).toBe(0)
    expect(plan.items.map((i) => i.decision)).toEqual([
      expect.objectContaining({ kind: 'invalid', reasons: expect.arrayContaining(['caption is empty']) }),
      expect.objectContaining({ kind: 'invalid', reasons: expect.arrayContaining(['caption is empty']) }),
    ])
    expect(plan.leftOut).toEqual([
      { videoId: 3, filename: 'part-3.mp4', reason: expect.stringContaining('no Facebook time yet') },
    ])

    await ctx.call('bulkUpdate', { ids: [1, 2], patch: { caption: 'Hello' } })
    attention = (await ctx.call('overview', {})).attention
    expect(attention.some((a) => a.kind === 'no-caption')).toBe(false)
    expect(attention.find((a) => a.kind === 'facebook-pending')?.count).toBe(2)
  })

  it('auto-schedules in name order, A → Z or Z → A, across Reels and Page videos', async () => {
    // part-2, part-5 and part-9 are short (Reels); the rest 3 minutes (Page videos).
    ctx = makeService({
      probe: async (file: string) => mediaInfo({ durationS: /part-[259]\.mp4$/.test(file) ? 30 : 180 }),
    })
    await addLong(10)
    const names = async (order: 'filename' | 'filename-desc') => {
      const plan = await ctx.call('schedulePreview', { order })
      const times = plan.rows.map((r) => Date.parse(r.at))
      expect(times).toEqual([...times].sort((a, b) => a - b))
      expect(new Set(plan.rows.map((r) => r.target))).toEqual(new Set(['REEL', 'VIDEO']))
      return plan.rows.map((r) => r.filename.replace('.mp4', ''))
    }
    const az = Array.from({ length: 10 }, (_, i) => `part-${i + 1}`)
    expect(await names('filename')).toEqual(az)
    expect(await names('filename-desc')).toEqual([...az].reverse())

    await ctx.call('scheduleApply', { order: 'filename' })
    const saved = (await ctx.call('listVideos', {})).items
      .slice()
      .sort((a, b) => Date.parse(a.scheduledAt!) - Date.parse(b.scheduledAt!))
      .map((v) => v.filename.replace('.mp4', ''))
    expect(saved).toEqual(az)
  })
})

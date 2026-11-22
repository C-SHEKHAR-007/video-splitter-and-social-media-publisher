import { afterEach, describe, expect, it } from 'vitest'
import { mediaInfo } from '../fixtures/factories.js'
import { makeService } from './service-helpers.js'

// Episode covers (PLAN rev 23): a cover frame per video, sent to Instagram as thumb_offset; it can't
// change once the Instagram post is prepared.
describe('covers', () => {
  let ctx: ReturnType<typeof makeService>
  afterEach(async () => {
    await ctx?.cleanup()
  })

  async function part() {
    const runDir = ctx.exportRun('Morning', 'run-1', 1)
    const r = await ctx.service.main('registerExportPart', {
      projectDir: `${ctx.dir}/projects/Morning`,
      projectRel: 'projects/Morning',
      runDir,
      runId: 'run-1',
      projectName: 'Morning',
      part: { index: 1, total: 1, label: 'Part 1', fileName: 'part-1.mp4', durationSec: 30 },
      afterExport: null,
    })
    if (!r.ok) throw new Error(r.error)
    await ctx.pub.jobs.wait((r.value as { jobId: string }).jobId)
    return (await ctx.call('listVideos', {})).items[0]!
  }
  const video = async () => (await ctx.call('listVideos', {})).items[0]!

  it('sets, clamps to the last frame, and clears a cover', async () => {
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 30 }) })
    const v = await part()
    expect(v.coverOffsetMs).toBeNull()
    await ctx.call('updateVideo', { id: v.id, version: v.version, patch: { coverOffsetMs: 12_500 } })
    expect((await video()).coverOffsetMs).toBe(12_500)
    await ctx.call('bulkUpdate', { ids: [v.id], patch: { coverOffsetMs: 90_000 } })
    expect((await video()).coverOffsetMs).toBe(29_900)
    await ctx.call('bulkUpdate', { ids: [v.id], patch: { coverOffsetMs: null } })
    expect((await video()).coverOffsetMs).toBeNull()
  })

  it('goes to Instagram as thumb_offset; once prepared it can’t change', async () => {
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 30 }) })
    await ctx.connect()
    const v = await part()
    await ctx.call('updateVideo', {
      id: v.id,
      version: v.version,
      patch: { caption: 'Hello', coverOffsetMs: 4_000, instagram: { action: 'POST_NOW' } },
    })
    const { jobId } = await ctx.call('instagramRunCycle', {})
    await ctx.pub.jobs.wait(jobId)
    // Prepared (container made): the cover is fixed now.
    await expect(
      ctx.call('bulkUpdate', { ids: [v.id], patch: { coverOffsetMs: 1_000 } }),
    ).resolves.toMatchObject({
      skipped: [expect.objectContaining({ reason: expect.stringMatching(/cover can’t change/) })],
    })
    const again = await ctx.call('instagramRunCycle', {})
    await ctx.pub.jobs.wait(again.jobId)
    expect(ctx.meta.media).toHaveLength(1)
    expect(ctx.meta.media[0]!.thumb_offset).toBe(4_000)
  })
})

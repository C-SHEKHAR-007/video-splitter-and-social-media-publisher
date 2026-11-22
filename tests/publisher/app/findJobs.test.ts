import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { jobAbout, pruneJobs, ranges } from '../../../electron/publisher/app/job-maintenance.js'
import { mediaInfo } from '../fixtures/factories.js'
import { makeService } from './service-helpers.js'

// Finding things (PLAN rev 21): one search across videos and series, readable job lines, old jobs
// pruned, safe jobs run again, and Activity searched across all of its history.
describe('search, jobs and activity', () => {
  let ctx: ReturnType<typeof makeService>
  afterEach(async () => {
    await ctx?.cleanup()
  })
  const sql = (q: string, ...args: unknown[]) => ctx.pub.handle.sqlite.prepare(q).run(...args)

  async function library(names: string[]) {
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 40 }) })
    const dir = join(ctx.dir, 'downloads')
    mkdirSync(dir, { recursive: true })
    const paths = names.map((n) => {
      const p = join(dir, n)
      writeFileSync(p, `video ${n}`)
      return p
    })
    const { jobId } = await ctx.call('addVideos', { paths, copy: false })
    await ctx.pub.jobs.wait(jobId)
    const items = (await ctx.call('listVideos', {})).items
    return (name: string) => items.find((v) => v.filename === name)!
  }

  it('search: every word matches, an episode number ranks first, series by name', async () => {
    const v = await library([
      ...Array.from({ length: 12 }, (_, i) => `Kismat_part_${i + 1}.mp4`),
      'Chef_part_7.mp4',
      'holiday.mp4',
    ])
    await ctx.call('bulkUpdate', {
      ids: [v('holiday.mp4').id],
      patch: { caption: 'Goa trip', hashtags: ['travel'] },
    })
    const r = await ctx.call('search', { q: 'kismat 7' })
    expect(r.videos[0]).toMatchObject({ label: 'Kismat · Ep 7', filename: 'Kismat_part_7.mp4' })
    expect(r.videos.map((x) => x.filename)).not.toContain('Chef_part_7.mp4')
    expect(r.series.map((s) => s.name)).toEqual(['Kismat'])
    expect((await ctx.call('search', { q: 'goa' })).videos.map((x) => x.filename)).toEqual(['holiday.mp4'])
    expect((await ctx.call('search', { q: '#travel' })).videos).toHaveLength(1)
    expect(await ctx.call('search', { q: '   ' })).toEqual({ videos: [], series: [] })
  })

  it('a job title says which episodes it handled', async () => {
    const v = await library([
      'Kismat_part_3.mp4',
      'Kismat_part_4.mp4',
      'Kismat_part_5.mp4',
      'Kismat_part_9.mp4',
      'x.mp4',
    ])
    const ids = ['Kismat_part_3.mp4', 'Kismat_part_4.mp4', 'Kismat_part_5.mp4', 'Kismat_part_9.mp4'].map(
      (n) => v(n).id,
    )
    expect(ranges([9, 3, 4, 5])).toBe('3–5, 9')
    expect(jobAbout(ctx.pub, { ids })).toBe('Kismat · Ep 3–5, 9')
    expect(jobAbout(ctx.pub, { ids: [...ids, v('x.mp4').id] })).toBe('Kismat · Ep 3–5, 9; 1 more video')
    expect(jobAbout(ctx.pub, { ids: [v('x.mp4').id] })).toBe('x.mp4')
    expect(jobAbout(ctx.pub, {})).toBeNull()
    const { jobId } = await ctx.call('validate', { ids })
    await ctx.pub.jobs.wait(jobId)
    const job = (await ctx.call('listJobs', {})).find((j) => j.id === jobId)
    expect(job?.title).toBe('Validate videos: Kismat · Ep 3–5, 9')
  })

  it('old finished jobs are pruned (never running ones, always the newest few)', async () => {
    ctx = makeService()
    const base = Date.now() - 40 * 86_400_000
    // old-0 is the newest of them and still running; old-4 the oldest.
    for (let i = 0; i < 5; i++)
      sql(
        "INSERT INTO jobs (id, kind, title, status, started_by, created_at) VALUES (?, 'backup', 'Back up', ?, 'scheduler', ?)",
        `old-${i}`,
        i === 0 ? 'running' : 'succeeded',
        new Date(base - i * 60_000).toISOString(),
      )
    expect(pruneJobs(ctx.pub, 30, 2)).toBe(3)
    const left = () =>
      (ctx.pub.handle.sqlite.prepare('SELECT id FROM jobs ORDER BY id').all() as Array<{ id: string }>).map(
        (j) => j.id,
      )
    expect(left()).toEqual(['old-0', 'old-1'])
    // Even with nothing kept by count, a running job stays.
    expect(pruneJobs(ctx.pub, 30, 0)).toBe(1)
    expect(left()).toEqual(['old-0'])
  })

  it('jobs filter and run again; a publish can never be run again', async () => {
    ctx = makeService()
    const { jobId } = await ctx.call('backupNow', {})
    await ctx.pub.jobs.wait(jobId)
    expect((await ctx.call('listJobs', { filter: 'mine' })).map((j) => j.kind)).toContain('backup')
    expect(await ctx.call('listJobs', { filter: 'failed' })).toEqual([])
    const again = await ctx.call('rerunJob', { id: jobId })
    await ctx.pub.jobs.wait(again.jobId)
    expect((await ctx.call('listJobs', {})).filter((j) => j.kind === 'backup')).toHaveLength(2)
    sql(
      "INSERT INTO jobs (id, kind, title, status, started_by) VALUES ('p1', 'publish', 'Publish', 'failed', 'you')",
    )
    await expect(ctx.call('rerunJob', { id: 'p1' })).rejects.toThrow(/can’t be run again/)
  })

  it('activity is searched across all of its history, with who and when', async () => {
    ctx = makeService()
    for (let i = 0; i < 260; i++)
      sql(
        "INSERT INTO audit_events (at, actor, action, message) VALUES (?, 'scheduler', 'note', ?)",
        new Date(Date.now() - (300 - i) * 60_000).toISOString(),
        i === 3 ? 'Kismat part 3 failed on Instagram' : `note ${i}`,
      )
    const found = await ctx.call('activity', { q: 'kismat' })
    expect(found.map((a) => a.message)).toEqual(['Kismat part 3 failed on Instagram'])
    expect(await ctx.call('activity', { q: 'kismat', actor: 'you' })).toEqual([])
  })
})

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PublishingEvent } from '@shared/publishing'
import { createMockMeta } from '../../../electron/publisher/app/mock-meta.js'
import type { ServiceOptions } from '../../../electron/publisher/app/service.js'
import { mediaInfo } from '../fixtures/factories.js'
import { makeService } from './service-helpers.js'

// What goes wrong around publishing (audit 1.0.1): no connection, a dead login, posts that vanished,
// uploads cut off. Nothing may be lost silently, sent twice, or repeated every 30 seconds.
describe('publishing troubles', () => {
  let ctx: ReturnType<typeof makeService>
  afterEach(async () => {
    await ctx?.cleanup()
  })

  type Answer = (url: URL, init: RequestInit) => Response | null | Promise<Response | null>
  let answer: Answer | null = null
  /** Minutes the publisher's clock is ahead. */
  let ahead = 0

  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const metaError = (code: number, message: string, subcode?: number, status = 400) =>
    reply({ error: { message, code, error_subcode: subcode, type: 'OAuthException' } }, status)
  const offline: Answer = () => {
    throw new TypeError('fetch failed')
  }
  const gone = (id: string) =>
    metaError(
      100,
      `Unsupported get request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions`,
      33,
    )

  async function library(n: number, durationS = 40, over: Partial<ServiceOptions> = {}): Promise<number[]> {
    answer = null
    ahead = 0
    const meta = createMockMeta({ latencyMs: 0 })
    const fetch = (async (input, init = {}) =>
      (await answer?.(new URL(String(input)), init)) ?? meta.fetch(input, init)) as typeof globalThis.fetch
    ctx = makeService({
      probe: async () => mediaInfo({ durationS }),
      fetch,
      openUrl: meta.openUrl,
      now: () => new Date(Date.now() + ahead * 60_000),
      ...over,
    })
    await ctx.connect()
    await ctx.call('updateSettings', {
      values: { MIN_UPLOAD_GAP_SECONDS: '0', DAILY_UPLOAD_LIMIT: '200', CATCHUP_GRACE_MINUTES: '30' },
    })
    const dir = join(ctx.dir, 'downloads')
    mkdirSync(dir, { recursive: true })
    const paths = Array.from({ length: n }, (_, i) => {
      const p = join(dir, `Kismat_part_${i + 1}.mp4`)
      writeFileSync(p, `video ${i + 1}`)
      return p
    })
    const { jobId } = await ctx.call('addVideos', { paths, copy: false })
    await ctx.pub.jobs.wait(jobId)
    const ids = (await ctx.call('listVideos', {})).items.map((v) => v.id).sort((a, b) => a - b)
    await ctx.call('bulkUpdate', { ids, patch: { caption: 'Kismat' } })
    return ids
  }
  const sql = (q: string, ...args: unknown[]) => ctx.pub.handle.sqlite.prepare(q).run(...args)
  const all = <T = Record<string, unknown>>(q: string, ...args: unknown[]) =>
    ctx.pub.handle.sqlite.prepare(q).all(...args) as T[]
  const fb = (id: number) => all('SELECT * FROM videos WHERE id = ?', id)[0]!
  const ig = (id: number) => all('SELECT * FROM platform_posts WHERE video_id = ?', id)[0]!
  const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString()
  const tick = async () => {
    await ctx.service.scheduler.tick()
    await ctx.pub.jobs.idle()
  }
  const notes = () =>
    ctx.events.filter((e): e is Extract<PublishingEvent, { type: 'notify' }> => e.type === 'notify')
  const attention = async () => (await ctx.call('overview', {})).attention
  const kinds = async () => (await attention()).map((a) => a.kind)
  const jobs = (kind: string) => all('SELECT id FROM jobs WHERE kind = ?', kind).length
  const planIg = (id: number, minutes: number) =>
    ctx.call('bulkUpdate', {
      ids: [id],
      patch: { instagram: { action: 'SCHEDULE', scheduledAt: inMinutes(minutes) } },
    })
  const planFb = (id: number, minutes: number) =>
    ctx.call('bulkUpdate', { ids: [id], patch: { action: 'SCHEDULE', scheduledAt: inMinutes(minutes) } })
  let key = 0
  const publish = async (ids: number[], draft = false) => {
    const { jobId } = await ctx.call('publish', { ids, draft, idempotencyKey: `test-key-${++key}` })
    await ctx.pub.jobs.wait(jobId)
  }
  /** A check right now instead of in ten minutes. */
  const check = async () => {
    ctx.pub.settings.set('app.lastReconcileAt', null)
    await tick()
  }

  describe('no connection', () => {
    it('posts wait and go out when it is back; none fails', async () => {
      const ids = await library(4)
      await planIg(ids[0]!, 30)
      await tick()
      expect(ig(ids[0]!).state).toBe('UPLOADED')
      sql('UPDATE platform_posts SET scheduled_at = ?', inMinutes(-1))
      await planIg(ids[1]!, 120)
      for (const [i, id] of ids.entries()) await planFb(id, 1440 * (i + 1))
      await ctx.call('setScheduler', { autopilot: true })
      answer = offline
      await tick()
      expect([ig(ids[0]!).state, ig(ids[1]!).state]).toEqual(['UPLOADED', 'READY'])
      expect(all("SELECT id FROM videos WHERE state = 'FAILED'")).toEqual([])
      expect(ig(ids[0]!)).toMatchObject({ last_error_code: 'NETWORK' })
      // The first one that finds nobody ends the run: the others aren't even tried.
      expect(all("SELECT id FROM videos WHERE last_error_code = 'NETWORK'")).toHaveLength(1)

      answer = null
      ahead = 3
      await tick()
      expect(ig(ids[0]!).state).toBe('PUBLISHED')
      expect(ig(ids[1]!).state).toBe('UPLOADED')
      await publish(ids)
      expect(all("SELECT id FROM videos WHERE state = 'SCHEDULED'")).toHaveLength(4)
      expect(fb(ids[0]!)).toMatchObject({ last_error: null, last_error_code: null })
    })

    it('a publish call cut off is checked, never sent again on a guess', async () => {
      const [id] = await library(1)
      await planIg(id!, 30)
      await tick()
      sql('UPDATE platform_posts SET scheduled_at = ?', inMinutes(-1))
      const real = ctx.pub.opts.fetch!
      let publishes = 0
      answer = async (url, init) => {
        if (!url.pathname.endsWith('media_publish')) return null
        // Instagram gets it, but the answer is lost, and then the connection is gone.
        publishes += 1
        answer = null
        await real(url, init)
        answer = offline
        throw new TypeError('fetch failed')
      }
      await tick()
      expect(ig(id!).state).toBe('PUBLISHING')
      await tick()
      expect(ig(id!).state).toBe('PUBLISHING')
      answer = null
      ahead = 5
      await tick()
      expect(ig(id!)).toMatchObject({ state: 'PUBLISHED', last_error: null })
      expect(publishes).toBe(1)
    })

    it('bytes that never all arrived start a new upload instead of waiting a day', async () => {
      const [id] = await library(1)
      await planIg(id!, 30)
      answer = (url) => (url.pathname.includes('ig-api-upload') ? offline(url, {}) : null)
      await tick()
      const first = ig(id!)
      expect(first).toMatchObject({ state: 'UPLOADING', upload_path: null, last_error_code: 'NETWORK' })
      answer = null
      ahead = 3
      await tick()
      expect(ig(id!).state).toBe('UPLOADED')
      expect(ig(id!).container_id).not.toBe(first.container_id)
    })
  })

  describe('a login Meta refuses', () => {
    const dead: Answer = () => metaError(190, 'Error validating access token: session expired', 463, 401)

    it('Facebook: one message, one job, an item on Home; Verify ends it', async () => {
      const [id] = await library(1)
      await planFb(id!, 60)
      await publish([id!])
      sql('UPDATE videos SET scheduled_at = ?', inMinutes(-1))
      await ctx.call('setScheduler', { autopilot: true })
      const before = { jobs: jobs('reconcile'), notes: notes().length }
      answer = dead
      for (let i = 0; i < 5; i++) await check()
      expect(jobs('reconcile') - before.jobs).toBe(1)
      expect(
        notes()
          .slice(before.notes)
          .map((n) => n.title),
      ).toEqual(['Facebook connection problem'])
      expect((await attention()).find((a) => a.kind === 'token')?.title).toBe('Facebook refused the login')
      answer = null
      await ctx.call('verifyFacebook', {})
      expect(await kinds()).not.toContain('token')
      await check()
      expect(jobs('reconcile') - before.jobs).toBe(2)
    })

    it('a failed check also waits ten minutes', async () => {
      const [id] = await library(1)
      await planFb(id!, 60)
      await publish([id!])
      sql('UPDATE videos SET scheduled_at = ?', inMinutes(-1))
      answer = offline
      for (let i = 0; i < 3; i++) await tick()
      expect(jobs('reconcile')).toBe(1)
    })

    it('Instagram: told once, and on Home', async () => {
      const [id] = await library(1)
      await planIg(id!, 30)
      answer = dead
      for (let i = 0; i < 5; i++) await tick()
      expect(jobs('instagram-cycle')).toBe(1)
      expect(notes().map((n) => n.title)).toEqual(['Instagram connection problem'])
      expect((await attention()).find((a) => a.kind === 'instagram-login')?.title).toBe(
        'Instagram refused the login',
      )
      expect(ig(id!).state).toBe('READY')
    })
  })

  describe('uploads cut off', () => {
    it('"Post now" stopped halfway by a quit shows on Home and can be sent at once', async () => {
      const [id] = await library(1)
      await ctx.call('bulkUpdate', { ids: [id!], patch: { action: 'POST_NOW' } })
      sql(
        "UPDATE videos SET state = 'UPLOADING', locked_by = '1@dead', lock_expires_at = ? WHERE id = ?",
        inMinutes(29),
        id,
      )
      await tick() // the only publisher here: the dead run's lease goes
      expect(fb(id!).locked_by).toBeNull()
      expect((await attention()).find((a) => a.kind === 'facebook-pending')?.videoIds).toEqual([id])
      await publish([id!])
      expect(fb(id!).state).toBe('PUBLISHED')
    })

    it('a lease of this run stays', async () => {
      const [id] = await library(1)
      sql(
        "UPDATE videos SET state = 'UPLOADING', locked_by = ?, lock_expires_at = ?",
        ctx.pub.owner,
        inMinutes(29),
      )
      await tick()
      expect(fb(id!).locked_by).toBe(ctx.pub.owner)
    })
  })

  describe('posts that vanished', () => {
    /** Scheduled posts, long past their time, as sent by an older version. */
    async function sentLongAgo(n = 1) {
      const ids = await library(n)
      for (const id of ids)
        sql(
          "UPDATE videos SET state = 'SCHEDULED', action = 'SCHEDULE', fb_video_id = ?, scheduled_at = ?, finish_sent_at = ? WHERE id = ?",
          `gone-${id}`,
          inMinutes(-27 * 1440),
          inMinutes(-30 * 1440),
          id,
        )
      return ids
    }
    const vanished =
      (found: unknown[] = []): Answer =>
      (url, init) => {
        const id = /(gone-\d+)$/.exec(url.pathname)?.[1]
        if (id) return gone(id)
        if (/\/(videos|video_reels)$/.test(url.pathname) && (init.method ?? 'GET') === 'GET')
          return reply({ data: url.pathname.endsWith('videos') ? found : [] })
        return null
      }

    it('Facebook: after an hour of the same answer they are lost: told once, never sent by themselves', async () => {
      const ids = await sentLongAgo(3)
      const audit = () =>
        all("SELECT id FROM audit_events WHERE video_id IS NOT NULL AND platform = 'facebook'").length
      answer = vanished()
      await check()
      const noted = audit()
      const attempts = all('SELECT id FROM publish_attempts').length
      for (let i = 0; i < 4; i++) await check()
      expect(fb(ids[0]!).state).toBe('SCHEDULED')
      // The same answer again leaves no trace.
      expect(audit()).toBe(noted)
      expect(all('SELECT id FROM publish_attempts')).toHaveLength(attempts)
      expect(notes()).toHaveLength(0)

      ahead = 61
      await check()
      for (const id of ids) expect(fb(id)).toMatchObject({ state: 'FAILED', last_error_code: 'GONE' })
      expect(notes().map((n) => n.title)).toEqual(['3 posts are no longer on Facebook'])
      const items = await attention()
      expect(items.find((a) => a.kind === 'facebook-lost')).toMatchObject({ count: 3 })
      expect(items.some((a) => a.kind === 'failed')).toBe(false)
      const before = jobs('reconcile')
      await check()
      expect(jobs('reconcile')).toBe(before) // settled: not checked any more

      // No bulk action brings them back.
      expect((await ctx.call('retry', {})).reset).toBe(0)
      expect((await ctx.call('bulkUpdate', { ids, patch: { action: 'POST_NOW' } })).updated).toBe(0)
      expect((await planFb(ids[0]!, 60)).skipped[0]!.reason).toContain('no longer on Facebook')
      expect(fb(ids[0]!).state).toBe('FAILED')

      // "They were deleted": settled for good.
      await ctx.call('bulkUpdate', { ids: ids.slice(0, 2), patch: { action: 'SKIP' } })
      expect(fb(ids[0]!)).toMatchObject({ state: 'SKIPPED', last_error_code: 'GONE' })
      expect((await attention()).find((a) => a.kind === 'facebook-lost')?.videoIds).toEqual([ids[2]])
      expect((await planFb(ids[0]!, 60)).updated).toBe(0)
      const { csv } = await ctx.call('exportCsv', { all: true })
      const planned = await ctx.call('importCsv', {
        text: csv.replaceAll('"SKIP",', '"POST_NOW",'),
        dryRun: false,
      })
      expect(planned.applied).toBe(false)
      expect(planned.errors).toHaveLength(2)

      // Sent again only when confirmed.
      answer = null
      expect((await ctx.call('retry', { ids: [ids[2]!], confirmLost: true })).reset).toBe(1)
      expect(fb(ids[2]!)).toMatchObject({ state: 'READY', last_error_code: null, fb_video_id: null })
    })

    it('a lost post that is READY all the same still isn’t sent', async () => {
      const [id] = await library(1)
      sql("UPDATE videos SET state = 'READY', action = 'POST_NOW', last_error_code = 'GONE' WHERE id = ?", id)
      await publish([id!])
      expect(all("SELECT id FROM publish_attempts WHERE step = 'START'")).toEqual([])
    })

    it('one clear match on the Page is linked again', async () => {
      const [id] = await sentLongAgo()
      const at = Math.floor(Date.parse(fb(id!).scheduled_at as string) / 1000)
      const match = {
        id: 'V-new',
        description: 'Kismat',
        created_time: at + 60,
        length: 40.2,
        permalink_url: '/reel/9/',
      }
      answer = vanished([match, { ...match, id: 'V-other', description: 'Something else' }])
      await check()
      ahead = 61
      await check()
      expect(fb(id!)).toMatchObject({
        state: 'PUBLISHED',
        fb_video_id: 'V-new',
        fb_permalink: 'https://www.facebook.com/reel/9/',
        last_error: null,
      })
    })

    it.each(['two matches', 'another video’s post', 'another length'])('%s: not guessed', async (variant) => {
      const ids = await sentLongAgo(2)
      const at = Math.floor(Date.parse(fb(ids[0]!).scheduled_at as string) / 1000)
      const match = { id: 'V-new', description: 'Kismat', created_time: at, length: 40 }
      sql(
        "UPDATE videos SET state = 'PUBLISHED', fb_video_id = 'V-linked', caption = 'Other' WHERE id = ?",
        ids[1],
      )
      answer = vanished(
        variant === 'two matches'
          ? [match, { ...match, id: 'V-2' }]
          : variant === 'another length'
            ? [{ ...match, length: 70 }]
            : [{ ...match, id: 'V-linked' }],
      )
      await check()
      ahead = 61
      await check()
      expect(fb(ids[0]!)).toMatchObject({ state: 'FAILED', last_error_code: 'GONE' })
    })

    it('not counted as lost while the Page can’t be searched, before its time, or on another Page', async () => {
      const ids = await sentLongAgo(3)
      sql('UPDATE videos SET scheduled_at = ? WHERE id = ?', inMinutes(500), ids[1])
      sql("UPDATE videos SET fb_post_id = '999_1' WHERE id = ?", ids[2])
      const searched = vanished()
      answer = (url, init) =>
        /\/(videos|video_reels)$/.test(url.pathname) ? offline(url, init) : searched(url, init)
      await check()
      ahead = 61
      await check()
      for (const id of ids) expect(fb(id).state).toBe('SCHEDULED')
    })

    it('Instagram: a publish that got no answer and whose upload is gone', async () => {
      const [id] = await library(1)
      await planIg(id!, 30)
      await tick()
      sql('UPDATE platform_posts SET scheduled_at = ?', inMinutes(-1))
      answer = (url) => (url.pathname.endsWith('media_publish') ? offline(url, {}) : null)
      await tick()
      const container = ig(id!).container_id as string
      answer = (url) => (url.pathname.endsWith(container) ? gone(container) : null)
      await tick()
      const checks = jobs('instagram-cycle')
      for (let i = 0; i < 3; i++) await tick()
      expect(ig(id!).state).toBe('PUBLISHING')
      expect(jobs('instagram-cycle')).toBe(checks) // not every 30 seconds
      ahead = 65
      expect(await kinds()).toContain('instagram-unsure')
      await tick()
      expect(ig(id!)).toMatchObject({ state: 'FAILED', last_error_code: 'GONE' })
      expect(await kinds()).toContain('instagram-lost')
      expect(notes().map((n) => n.title)).toEqual(['A post is no longer on Instagram'])
      expect((await ctx.call('instagramRetry', {})).reset).toBe(0)
      expect((await planIg(id!, 60)).updated).toBe(0)

      // Settled as deleted: no plan picks it up again.
      await ctx.call('bulkUpdate', { ids: [id!], patch: { instagram: { action: 'SKIP' } } })
      expect(ig(id!).state).toBe('SKIPPED')
      expect(await kinds()).not.toContain('instagram-lost')
      expect((await planIg(id!, 60)).updated).toBe(0)
      await planFb(id!, 300)
      const fromFacebook = await ctx.call('instagramPlan', { ids: [id!], offsetMinutes: 0, apply: true })
      expect(fromFacebook.planned).toBe(0)
      expect(fromFacebook.skipped[0]!.reason).toContain('may already be on Instagram')
      expect(ig(id!).state).toBe('SKIPPED')
    })
  })

  describe('Instagram', () => {
    it('a caption edited after preparing is the one posted; the same text keeps the upload', async () => {
      const [id] = await library(1)
      await planIg(id!, 30)
      await tick()
      const container = ig(id!).container_id
      await ctx.call('bulkUpdate', { ids: [id!], patch: { caption: 'Kismat' } })
      expect(ig(id!)).toMatchObject({ state: 'UPLOADED', container_id: container })
      let posted = ''
      answer = (url, init) => {
        if (url.pathname.endsWith('/media') && init.body instanceof URLSearchParams)
          posted = init.body.get('caption') ?? ''
        return null
      }
      await ctx.call('bulkUpdate', { ids: [id!], patch: { caption: 'Kismat, corrected' } })
      expect(ig(id!)).toMatchObject({ state: 'READY', container_id: null })
      await tick()
      expect(posted).toBe('Kismat, corrected')
      expect(ig(id!).state).toBe('UPLOADED')
      sql("UPDATE platform_posts SET locked_by = 'x', lock_expires_at = ?", inMinutes(10))
      expect((await ctx.call('bulkUpdate', { ids: [id!], patch: { caption: 'Too late' } })).updated).toBe(0)
      expect(fb(id!).caption).toBe('Kismat, corrected')
    })

    it('a caption changed by CSV import drops the prepared upload too', async () => {
      const [id] = await library(1)
      await planIg(id!, 30)
      await tick()
      const { csv } = await ctx.call('exportCsv', { all: true })
      const r = await ctx.call('importCsv', {
        text: csv.replace('"Kismat"', '"From the sheet"'),
        dryRun: false,
      })
      expect(r).toMatchObject({ applied: true, changed: 1 })
      expect(ig(id!)).toMatchObject({ state: 'READY', container_id: null })
    })

    it('"same times as Facebook" leaves posts skipped on purpose alone, unless chosen', async () => {
      const [id] = await library(1)
      await planFb(id!, 300)
      await planIg(id!, 300)
      await ctx.call('bulkUpdate', { ids: [id!], patch: { instagram: { action: 'SKIP' } } })
      expect((await ctx.call('instagramPlan', { offsetMinutes: 0, apply: true })).planned).toBe(0)
      expect(ig(id!).state).toBe('SKIPPED')
      expect((await ctx.call('instagramPlan', { ids: [id!], offsetMinutes: 0, apply: true })).planned).toBe(1)
    })

    it('a post that falls due during a long re-encode still goes out', async () => {
      let release!: () => void
      const gate = new Promise<void>((r) => (release = r))
      let slow = false
      const ids = await library(2, 40, {
        normalize: async (v) => {
          if (slow) await gate
          return { path: v.filePath, transcoded: false, cached: false }
        },
      })
      await planIg(ids[0]!, 30)
      await tick()
      const { runInstagramCycle } = await import('../../../electron/publisher/core/instagram/cycle.js')
      slow = true
      await planIg(ids[1]!, 120)
      const cycle = runInstagramCycle(ctx.pub.instagramDeps(), { config: ctx.pub.config(), dueCheckMs: 10 })
      await new Promise((r) => setTimeout(r, 50))
      expect(ig(ids[0]!).state).toBe('UPLOADED')
      sql('UPDATE platform_posts SET scheduled_at = ? WHERE video_id = ?', inMinutes(-1), ids[0])
      await expect.poll(() => ig(ids[0]!).state).toBe('PUBLISHED')
      expect(ig(ids[1]!).state).toBe('READY')
      release()
      const report = await cycle
      expect(report.items.filter((i) => i.outcome?.result === 'published')).toHaveLength(1)
      expect(ig(ids[1]!).state).toBe('UPLOADED')
    })

    it('a video Instagram can’t process fails once instead of being uploaded forever', async () => {
      const [id] = await library(1, 40, {
        timing: { pollIntervalMs: 1, processingWaitMs: 0, postNowWaitS: 1, backoffMs: [1] },
      })
      await ctx.call('bulkUpdate', { ids: [id!], patch: { instagram: { action: 'POST_NOW' } } })
      let uploads = 0
      let polls = 0
      answer = (url, init) => {
        if (url.pathname.endsWith('/media') && init.method === 'POST') uploads += 1
        if (/\/C\d+$/.test(url.pathname) && (init.method ?? 'GET') === 'GET')
          return reply({ status_code: ++polls > 1 ? 'ERROR' : 'IN_PROGRESS', status: 'Error: 2207026' })
        return null
      }
      for (let i = 0; i < 5; i++) await tick()
      expect(uploads).toBe(1)
      expect(ig(id!)).toMatchObject({ state: 'FAILED' })
      expect(ig(id!).last_error).toContain('2207026')
      expect(notes().map((n) => n.title)).toEqual(['Instagram post failed'])
    })

    it('planning a failed post is a real new try; otherwise why it failed stays', async () => {
      const [id] = await library(1)
      await planIg(id!, 30)
      const fail = () =>
        sql(
          "UPDATE platform_posts SET state = 'FAILED', last_error = 'boom', last_error_code = '100', container_id = 'C-old', retry_count = 3, next_attempt_at = ?",
          inMinutes(60),
        )
      fail()
      await ctx.call('bulkUpdate', { ids: [id!], patch: { instagram: { action: null } } })
      expect(ig(id!)).toMatchObject({ state: 'FAILED', last_error: 'boom', action: null, scheduled_at: null })
      fail()
      await planIg(id!, 45)
      expect(ig(id!)).toMatchObject({
        state: 'READY',
        last_error: null,
        last_error_code: null,
        container_id: null,
        retry_count: 0,
        next_attempt_at: null,
      })
      await tick()
      expect(ig(id!).state).toBe('UPLOADED')
    })
  })

  describe('Facebook', () => {
    it('planning a failed video is a real new try; no plan means no time', async () => {
      const [id] = await library(1)
      await planFb(id!, 60)
      sql(
        "UPDATE videos SET state = 'FAILED', last_error = 'boom', last_error_code = '100', fb_video_id = 'old', retry_count = 3",
      )
      await planFb(id!, 90)
      expect(fb(id!)).toMatchObject({ state: 'READY', last_error: null, fb_video_id: null, retry_count: 0 })
      await ctx.call('bulkUpdate', { ids: [id!], patch: { action: null } })
      expect(fb(id!)).toMatchObject({ state: 'NEW', action: null, scheduled_at: null })
    })

    it('a post moved on Facebook takes its new time, and is written down once', async () => {
      const [id] = await library(1)
      await planFb(id!, 60)
      await publish([id!])
      sql("UPDATE videos SET scheduled_at = ?, source_project = 'projects/x'", inMinutes(-60))
      const history = () => ctx.toMain.filter((m) => m.kind === 'history').length
      const before = history()
      for (let i = 0; i < 3; i++) await check() // the mock says "scheduled", without a later time
      expect(history()).toBe(before)
      const later = Math.floor(Date.now() / 1000) + 86_400
      answer = (url) =>
        url.pathname.endsWith(fb(id!).fb_video_id as string)
          ? reply({
              status: {
                video_status: 'ready',
                publishing_phase: { publish_status: 'scheduled', publish_time: later },
              },
            })
          : null
      for (let i = 0; i < 3; i++) await check()
      expect(Date.parse(fb(id!).scheduled_at as string)).toBe(later * 1000)
      expect(history()).toBe(before + 1)
    })

    it('a private draft stays a draft when Facebook only says "not public"', async () => {
      const [id] = await library(1, 200)
      await planFb(id!, 3 * 1440)
      let polls = 0
      answer = (url) =>
        /\/V\d+$/.test(url.pathname)
          ? reply({ published: false, status: { video_status: ++polls < 2 ? 'processing' : 'ready' } })
          : null
      await publish([id!], true)
      expect(fb(id!)).toMatchObject({ state: 'PROCESSING', submitted_as: 'draft' })
      await check()
      expect(fb(id!).state).toBe('DRAFT')
    })

    it('an upload that took too long isn’t finished with a time Facebook refuses', async () => {
      const [id] = await library(1)
      await planFb(id!, 20)
      let finishes = 0
      answer = (url, init) => {
        if (url.host.startsWith('rupload')) ahead = 15
        if (init.body instanceof URLSearchParams && init.body.get('upload_phase') === 'finish') finishes += 1
        return null
      }
      await publish([id!])
      expect(finishes).toBe(0)
      expect(fb(id!)).toMatchObject({ state: 'UPLOADING', last_error_code: 'LATE', finish_sent_at: null })
      expect(await kinds()).toContain('facebook-overdue')
      // Catch-up gives it a new time; the upload is finished, not repeated.
      await ctx.call('catchUp', { ids: [id!], platform: 'facebook', action: 'post-spaced', apply: true })
      answer = (url) => (url.host.startsWith('rupload') ? metaError(100, 'uploaded twice') : null)
      await publish([id!])
      expect(fb(id!)).toMatchObject({ state: 'SCHEDULED', last_error: null })
    })
  })
})

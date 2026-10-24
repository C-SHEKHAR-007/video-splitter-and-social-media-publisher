import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AfterExport } from '@shared/publishing'
import { DEFAULT_AFTER_EXPORT } from '@shared/publishing'
import { findPost, updatePost } from '../../../electron/publisher/core/db/platform-post-repository.js'
import { makeService } from './service-helpers.js'

const AFTER: AfterExport = {
  ...DEFAULT_AFTER_EXPORT,
  enabled: true,
  captionTemplate: 'Part {part}/{total} — {name}',
}

describe('publishing service', () => {
  let ctx: ReturnType<typeof makeService>
  afterEach(async () => {
    await ctx.cleanup()
  })

  async function register(run: string, part: number, total: number, afterExport: AfterExport | null = AFTER) {
    const runDir = ctx.exportRun('Morning', run, total)
    const r = await ctx.service.main('registerExportPart', {
      projectDir: `${ctx.dir}/projects/Morning`,
      projectRel: 'projects/Morning',
      runDir,
      runId: run,
      projectName: 'Morning',
      part: { index: part, total, label: `Part ${part}`, fileName: `part-${part}.mp4`, durationSec: 30 },
      afterExport,
    })
    if (!r.ok) throw new Error(r.error)
    await ctx.pub.jobs.wait((r.value as { jobId: string }).jobId)
    return ctx.pub.jobs.get((r.value as { jobId: string }).jobId)
  }

  it('registers an export part once, linked to its project and run, with "After export" applied', async () => {
    ctx = makeService()
    const job = await register('2026-10-21 10-00-00', 2, 3)
    expect(job?.status).toBe('succeeded')
    const again = await register('2026-10-21 10-00-00', 2, 3)
    expect((again?.result as { created: boolean }).created).toBe(false)

    const page = await ctx.call('listVideos', {})
    expect(page.total).toBe(1)
    const v = page.items[0]!
    expect(v.source).toEqual({
      project: 'projects/Morning',
      run: '2026-10-21 10-00-00',
      part: 2,
      total: 3,
      label: 'Part 2',
    })
    expect(v.instagramReady).toBe(true)
    expect(v.caption).toBe('Part 2/3 — Morning')
    expect(v.action).toBe('SCHEDULE')
    expect(v.instagram?.action).toBe('SCHEDULE')
    expect(v.instagram?.scheduledAt).toBe(v.scheduledAt)
    expect(ctx.toMain.filter((m) => m.kind === 'history').map((m) => m.kind === 'history' && m.type)).toEqual(
      ['publish-queued', 'publish-scheduled'],
    )
  })

  it('leaves a part unscheduled when "After export" is off', async () => {
    ctx = makeService()
    await register('run-a', 1, 1, null)
    const [v] = (await ctx.call('listVideos', {})).items
    expect(v?.action).toBeNull()
    expect(v?.instagram).toBeNull()
  })

  it('connects with Facebook (mock), schedules on Facebook, and records it everywhere', async () => {
    ctx = makeService()
    await ctx.connect()
    const accounts = await ctx.call('accounts', {})
    expect(accounts.facebook).toMatchObject({ connected: true, pageName: 'Mock Page', tokenStore: 'memory' })
    expect(accounts.instagram).toMatchObject({ connected: true, username: 'mock.reels' })
    expect((await ctx.call('settings', {})).secrets.FACEBOOK_APP_SECRET).toBe(true)

    await register('run-b', 1, 2)
    const plan = await ctx.call('publishPreview', {})
    expect(plan.items.map((i) => i.decision.kind)).toEqual(['schedule'])

    const { jobId } = await ctx.call('publish', { idempotencyKey: 'click-1-abcdef' })
    await ctx.pub.jobs.wait(jobId)
    const job = await ctx.call('getJob', { id: jobId })
    expect(job?.status).toBe('succeeded')
    expect(job?.result).toMatchObject({ scheduled: 1, failed: 0 })
    expect(job?.events.some((e) => e.message.includes('scheduled'))).toBe(true)

    const [v] = (await ctx.call('listVideos', {})).items
    expect(v?.state).toBe('SCHEDULED')
    const activity = await ctx.call('activity', {})
    expect(activity.map((a) => a.action)).toContain('scheduled')
    expect(
      ctx.events.some((e) => e.type === 'job' && e.job.id === jobId && e.job.status === 'succeeded'),
    ).toBe(true)
  })

  it('returns the same job for a repeated publish click', async () => {
    ctx = makeService()
    await ctx.connect()
    const a = await ctx.call('publish', { idempotencyKey: 'same-key-123' })
    const b = await ctx.call('publish', { idempotencyKey: 'same-key-123' })
    expect(b.jobId).toBe(a.jobId)
    await ctx.pub.jobs.wait(a.jobId)
  })

  it('prepares and then posts a due Instagram post, and writes the history entry', async () => {
    ctx = makeService()
    await ctx.connect()
    await register('run-c', 1, 1, null)
    const [v] = (await ctx.call('listVideos', {})).items
    await ctx.call('updateVideo', {
      id: v!.id,
      version: v!.version,
      patch: { caption: 'Hello', instagram: { action: 'POST_NOW' } },
    })

    for (let i = 0; i < 2; i++) {
      const { jobId } = await ctx.call('instagramRunCycle', {})
      await ctx.pub.jobs.wait(jobId)
    }
    const status = await ctx.call('instagramStatus', {})
    expect(status.counts.PUBLISHED).toBe(1)
    expect(ctx.meta.media).toHaveLength(1)
    expect(ctx.toMain.some((m) => m.kind === 'history' && m.type === 'published-instagram')).toBe(true)
  })

  it('holds back overdue Instagram posts (catch-up) until you choose, then reschedules them', async () => {
    ctx = makeService()
    await ctx.connect()
    await register('run-d', 1, 1)
    const [v] = (await ctx.call('listVideos', {})).items
    const post = findPost(ctx.pub.db, v!.id, 'instagram')!
    updatePost(ctx.pub.db, post.id, { scheduledAt: new Date(Date.now() - 6 * 3_600_000).toISOString() })

    const overview = await ctx.call('overview', {})
    expect(overview.attention.find((a) => a.kind === 'overdue')?.videoIds).toEqual([v!.id])
    const status = await ctx.call('instagramStatus', {})
    expect(status.overdue.map((o) => o.videoId)).toEqual([v!.id])

    // The scheduler's own cycle leaves it alone.
    await ctx.service.scheduler.tick()
    await ctx.pub.jobs.idle()
    expect(findPost(ctx.pub.db, v!.id, 'instagram')?.state).toBe('READY')
    expect(ctx.meta.media).toHaveLength(0)

    const preview = await ctx.call('catchUp', { action: 'reschedule', ids: [v!.id], apply: false })
    expect(Date.parse(preview.changes[0]!.at!)).toBeGreaterThan(Date.now())
    await ctx.call('catchUp', { action: 'reschedule', ids: [v!.id], apply: true })
    expect((await ctx.call('instagramStatus', {})).overdue).toEqual([])
  })

  it('warns about planned Facebook posts not yet sent to Facebook, and autopilot sends them', async () => {
    ctx = makeService()
    await ctx.connect()
    await register('run-p', 1, 1)
    const pending = (await ctx.call('overview', {})).attention.find((a) => a.kind === 'facebook-pending')
    expect(pending).toMatchObject({ count: 1, title: expect.stringContaining('not sent to Facebook yet') })

    // Off by default: the scheduler does not send it.
    await ctx.service.scheduler.tick()
    await ctx.pub.jobs.idle()
    expect((await ctx.call('listVideos', {})).items[0]?.state).toBe('READY')

    await ctx.call('updateSettings', { values: { AUTOPILOT: 'on' } })
    await ctx.service.scheduler.tick()
    await ctx.pub.jobs.idle()
    const [v] = (await ctx.call('listVideos', {})).items
    expect(v?.state).toBe('SCHEDULED') // handed to Facebook's own scheduling
    expect(ctx.meta.fb.size).toBe(1)
    expect((await ctx.call('overview', {})).attention.some((a) => a.kind === 'facebook-pending')).toBe(false)
  })

  it('keeps Facebook autopilot going while the Instagram step keeps failing', async () => {
    ctx = makeService()
    await ctx.connect()
    await register('run-iso', 1, 1)
    await ctx.call('updateSettings', { values: { AUTOPILOT: 'on' } })
    const scheduler = ctx.service.scheduler as unknown as { instagram: () => Promise<void> }
    vi.spyOn(scheduler, 'instagram').mockRejectedValue(new Error('Instagram is down'))
    await ctx.service.scheduler.tick()
    await ctx.pub.jobs.idle()
    expect((await ctx.call('listVideos', {})).items[0]?.state).toBe('SCHEDULED')
    expect(ctx.service.scheduler.state().lastError).toContain('instagram: Instagram is down')
  })

  it('flags Facebook posts that missed their time and catches them up', async () => {
    ctx = makeService()
    await ctx.connect()
    await register('run-o', 1, 2)
    await register('run-o', 2, 2)
    const items = (await ctx.call('listVideos', {})).items
    const past = new Date(Date.now() - 3 * 3_600_000).toISOString()
    for (const v of items)
      await ctx
        .call('updateVideo', { id: v.id, version: v.version, patch: { scheduledAt: past } })
        .catch(() => {
          // The patch refuses times in the past; set it directly, as if the app had been closed.
          ctx.pub.handle.sqlite.prepare('UPDATE videos SET scheduled_at = ? WHERE id = ?').run(past, v.id)
        })
    const overdue = (await ctx.call('overview', {})).attention.find((a) => a.kind === 'facebook-overdue')
    expect(overdue?.count).toBe(2)
    // Nothing goes out by itself: the plan refuses times in the past.
    const plan = await ctx.call('publishPreview', {})
    expect(plan.items.every((i) => i.decision.kind === 'skip' || i.decision.kind === 'invalid')).toBe(true)

    const ids = items.map((v) => v.id)
    const preview = await ctx.call('catchUp', {
      action: 'reschedule',
      ids,
      apply: false,
      platform: 'facebook',
    })
    expect(preview.changes.every((c) => c.at && Date.parse(c.at) > Date.now())).toBe(true)
    await ctx.call('catchUp', { action: 'post-spaced', ids, apply: true, platform: 'facebook' })
    const after = (await ctx.call('listVideos', {})).items
    const times = after.map((v) => Date.parse(v.scheduledAt!)).sort((a, b) => a - b)
    expect(times[0]).toBeGreaterThan(Date.now() + 10 * 60_000)
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(15 * 60_000)
    expect((await ctx.call('overview', {})).attention.some((a) => a.kind === 'facebook-overdue')).toBe(false)
    await ctx.call('catchUp', { action: 'skip', ids: [ids[0]!], apply: true, platform: 'facebook' })
  })

  it('connects the Page even when Instagram permissions are declined', async () => {
    ctx = makeService({}, { declineScopes: ['instagram_basic', 'instagram_content_publish'] })
    await ctx.call('updateSettings', { values: { FACEBOOK_APP_ID: '1111' }, appSecret: 'app-secret' })
    await ctx.call('connectFacebook', { withInstagram: true, withAnalytics: false })
    await ctx.service.login.settled()
    const state = ctx.service.login.current()
    expect(state).toMatchObject({
      state: 'done',
      pageName: 'Mock Page',
      note: expect.stringContaining('Instagram'),
    })
    const accounts = await ctx.call('accounts', {})
    expect(accounts.facebook.connected).toBe(true)
    expect(accounts.instagram.connected).toBe(false)
  })

  it('connects Instagram directly (no Facebook Page) and posts through your own storage', async () => {
    ctx = makeService()
    const saved = await ctx.call('saveInstagramDirect', {
      appId: '2222',
      appSecret: 'ig-secret',
      storage: {
        endpoint: 'https://mock-storage.test',
        region: 'auto',
        bucket: 'reels',
        accessKeyId: 'AKIDEXAMPLE',
        secretAccessKey: 'storage-secret',
      },
    })
    expect(saved.ok).toBe(true)
    expect(saved.view.storage).toMatchObject({ ready: true, secretSet: true, bucket: 'reels' })
    expect(JSON.stringify(saved.view)).not.toContain('storage-secret')
    expect(await ctx.call('testStorage', {})).toMatchObject({ ok: true })
    expect(ctx.meta.objects.size).toBe(0) // the test file is removed again

    await ctx.call('connectInstagramDirect', {})
    await ctx.service.instagramLogin.settled()
    expect(ctx.service.instagramLogin.current()).toMatchObject({ state: 'done', username: 'mock.reels' })
    const accounts = await ctx.call('accounts', {})
    expect(accounts.facebook.connected).toBe(false)
    expect(accounts.instagram).toMatchObject({ connected: true, via: 'direct', ready: true })
    expect(Date.parse(accounts.instagram.tokenExpiresAt!)).toBeGreaterThan(Date.now() + 50 * 86_400_000)
    expect(ctx.store.get('instagram-user')).toBe('MOCK-IG-LONG')

    // Instagram only: its own schedule, then "post now" goes out by itself.
    await register('run-ig', 1, 1, null)
    const plan = await ctx.call('instagramSchedule', { apply: true })
    expect(plan.rows).toHaveLength(1)
    const [v] = (await ctx.call('listVideos', {})).items
    expect(v?.instagram?.action).toBe('SCHEDULE')
    await ctx.call('updateVideo', {
      id: v!.id,
      version: v!.version,
      patch: { caption: 'Direct', instagram: { action: 'POST_NOW' } },
    })
    for (let i = 0; i < 2; i++) {
      const { jobId } = await ctx.call('instagramRunCycle', {})
      await ctx.pub.jobs.wait(jobId)
    }
    expect((await ctx.call('instagramStatus', {})).counts.PUBLISHED).toBe(1)
    expect(ctx.meta.fetchedVideoUrls).toHaveLength(1)
    expect(ctx.meta.fetchedVideoUrls[0]).toMatch(
      /^https:\/\/mock-storage\.test\/reels\/reel-studio\/.*X-Amz-Signature=/,
    )
    expect(ctx.meta.objects.size).toBe(0) // Instagram has it: the storage copy is gone

    // The token is renewed well before its 60 days run out.
    ctx.pub.handle.sqlite
      .prepare("UPDATE app_state SET value = ? WHERE key = 'instagram_token_expires'")
      .run(new Date(Date.now() + 10 * 86_400_000).toISOString())
    ctx.pub.handle.sqlite
      .prepare("UPDATE app_state SET value = ? WHERE key = 'instagram_token_refreshed'")
      .run(new Date(Date.now() - 3 * 86_400_000).toISOString())
    await ctx.service.scheduler.tick()
    expect(ctx.store.get('instagram-user')).toMatch(/^MOCK-IG-REFRESHED/)

    // Facebook is separate: connecting and disconnecting it leaves the direct Instagram login alone.
    await ctx.call('updateSettings', { values: { FACEBOOK_APP_ID: '1111' }, appSecret: 'app-secret' })
    await ctx.call('connectFacebook', { withInstagram: false, withAnalytics: false })
    await ctx.service.login.settled()
    await ctx.call('disconnectFacebook', {})
    expect((await ctx.call('accounts', {})).instagram).toMatchObject({ connected: true, via: 'direct' })
    await ctx.call('disconnectInstagram', {})
    expect((await ctx.call('accounts', {})).instagram.connected).toBe(false)
    expect(ctx.store.get('instagram-user')).toBeUndefined()
  })

  it('says Instagram needs storage when connected directly without it', async () => {
    ctx = makeService()
    await ctx.call('saveInstagramDirect', { appId: '2222', appSecret: 'ig-secret' })
    await ctx.call('connectInstagramToken', { token: 'MOCK-IG-LONG-PASTED-TOKEN' })
    const o = await ctx.call('overview', {})
    expect(o.attention.map((a) => a.kind)).toContain('instagram-storage')
    expect((await ctx.call('accounts', {})).instagram).toMatchObject({ via: 'direct', ready: false })
  })

  it('finds a business Page Facebook leaves out of /me/accounts, from the Pages shared at login', async () => {
    ctx = makeService({}, { pages: 'business' })
    await ctx.call('updateSettings', { values: { FACEBOOK_APP_ID: '1111' }, appSecret: 'app-secret' })
    await ctx.call('connectFacebook', { withInstagram: false, withAnalytics: false })
    await ctx.service.login.settled()
    expect(ctx.service.login.current()).toMatchObject({ state: 'done', pageName: 'Mock Page' })
    expect((await ctx.call('accounts', {})).facebook.connected).toBe(true)
  })

  it('explains a login that shared no Page: who logged in and how to share it', async () => {
    ctx = makeService({}, { pages: 'none' })
    await ctx.call('updateSettings', { values: { FACEBOOK_APP_ID: '1111' }, appSecret: 'app-secret' })
    await ctx.call('connectFacebook', { withInstagram: true, withAnalytics: false })
    await ctx.service.login.settled()
    const state = ctx.service.login.current()
    expect(state.state).toBe('failed')
    expect(state.state === 'failed' && state.error).toMatch(/“Mock Person”.*no Page was shared.*Edit access/)
  })

  it('forgets a mock Page left in real data by an older build, and never pins a login to it', async () => {
    ctx = makeService()
    await ctx.connect()
    ctx.store.delete('page:101') // as in real data: the mock token lived elsewhere
    await ctx.restart({ purgeMockLeftovers: true })
    const accounts = await ctx.call('accounts', {})
    expect(accounts.facebook).toMatchObject({ connected: false, pageId: null, pageName: null })
    expect(accounts.instagram.connected).toBe(false)
    expect(accounts.analyticsGranted).toBe(false)
  })

  it('marks jobs that were running when the app stopped as interrupted', async () => {
    ctx = makeService()
    const id = ctx.pub.jobs.start({ kind: 'scan', title: 'quick', startedBy: 'you' }, async () => undefined)
    await ctx.pub.jobs.wait(id)
    // As if the app died mid-run: the row still says running.
    ctx.pub.handle.sqlite.prepare("UPDATE jobs SET status = 'running' WHERE id = ?").run(id)
    await ctx.restart()
    expect((await ctx.call('getJob', { id }))?.status).toBe('interrupted')
  })

  it('validates settings and never returns the app secret', async () => {
    ctx = makeService()
    const bad = await ctx.call('updateSettings', { values: { TIMEZONE: 'Mars/Base' } })
    expect(bad.ok).toBe(false)
    expect(bad.problems.join()).toMatch(/TIMEZONE/)
    const unknown = await ctx.call('updateSettings', { values: { DATABASE_URL: '/tmp/x.db' } })
    expect(unknown.ok).toBe(false)
    const ok = await ctx.call('updateSettings', {
      values: { REEL_SLOTS: '08:00,19:30' },
      appSecret: 's3cret',
    })
    expect(ok.ok).toBe(true)
    const view = await ctx.call('settings', {})
    expect(view.values.REEL_SLOTS).toBe('08:00,19:30')
    expect(JSON.stringify(view)).not.toContain('s3cret')
    expect(ctx.store.get('app-secret')).toBe('s3cret')
  })

  it('replays events a reloaded window missed', async () => {
    ctx = makeService()
    const before = ctx.pub.events.lastId()
    await ctx.call('updateSettings', { values: { REEL_SLOTS: '09:00' } })
    const missed = await ctx.call('eventsSince', { afterId: before })
    expect(missed.map((e) => e.type)).toContain('settings')
    expect(missed.every((e) => e.id > before)).toBe(true)
  })

  it('answers bad calls with a readable error instead of throwing', async () => {
    ctx = makeService()
    expect(await ctx.service.call('nope', {})).toMatchObject({
      ok: false,
      error: expect.stringContaining('Unknown'),
    })
    expect(await ctx.service.call('getVideo', { id: -1 })).toMatchObject({ ok: false, code: 'invalid' })
    expect(await ctx.service.call('publish', { idempotencyKey: 'abcdefgh1' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('No Facebook Page connected'),
    })
  })

  it('moves an Instagram post that is already prepared without re-uploading it (P16)', async () => {
    ctx = makeService()
    await ctx.connect()
    await register('run-e', 1, 1, null)
    const [v] = (await ctx.call('listVideos', {})).items
    const soon = new Date(Date.now() + 3_600_000).toISOString()
    await ctx.call('updateVideo', {
      id: v!.id,
      version: v!.version,
      patch: { caption: 'Hello', instagram: { action: 'SCHEDULE', scheduledAt: soon } },
    })
    const { jobId } = await ctx.call('instagramRunCycle', {})
    await ctx.pub.jobs.wait(jobId)
    const prepared = findPost(ctx.pub.db, v!.id, 'instagram')!
    expect(prepared.state).toBe('UPLOADED')

    const later = new Date(Date.now() + 2 * 3_600_000).toISOString()
    const fresh = (await ctx.call('getVideo', { id: v!.id }))!
    await ctx.call('updateVideo', {
      id: v!.id,
      version: fresh.version,
      patch: { instagram: { action: 'SCHEDULE', scheduledAt: later } },
    })
    const moved = findPost(ctx.pub.db, v!.id, 'instagram')!
    expect(moved).toMatchObject({ state: 'UPLOADED', containerId: prepared.containerId, scheduledAt: later })
  })
})

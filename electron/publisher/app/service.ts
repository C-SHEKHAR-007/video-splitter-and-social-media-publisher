import { existsSync } from 'node:fs'
import { runInTransaction } from '../core/db/client.js'
import { join } from 'node:path'
import { asc, eq, inArray } from 'drizzle-orm'
import { ZodError } from 'zod'
import {
  PUBLISHING_CALLS,
  RERUNNABLE_JOBS,
  type AccountsView,
  type CallResult,
  type MainRequests,
  type PublishingMethod,
  type PublishingParams,
  type PublishingResults,
  type PublishPlan,
  type PublishPlanItem,
} from '@shared/publishing'
import { renderCsv } from '../core/csv/export-service.js'
import { applyImport, planImport } from '../core/csv/import-service.js'
import { deleteAppState, getAppState, isPublishingPaused, setAppState } from '../core/db/app-state.js'
import { insertPost, listPosts, updatePost } from '../core/db/platform-post-repository.js'
import { instagramBlockers } from '../core/media/instagram-spec.js'
import { recheckVideos } from '../core/media/recheck-service.js'
import { updateVideoIfVersion } from '../core/db/video-repository.js'
import { isLostPost } from '../core/domain/states.js'
import { stateAfterActionChange } from '../core/domain/transitions.js'
import { captionTemplates, hashtagSets, videos } from '../core/db/schema.js'
import { runChecks } from '../core/doctor/checks.js'
import { logout } from '../core/facebook/login-service.js'
import { verifyPageToken } from '../core/facebook/verify-service.js'
import {
  isInstagramPaused,
  linkInstagramAccount,
  storedInstagramAccount,
} from '../core/instagram/connect-service.js'
import { planInstagramFromFacebook } from '../core/instagram/plan-service.js'
import { POST_RESET, resetPostsForRetry } from '../core/instagram/retry.js'
import { mediaBinaries } from '../core/media/binaries.js'
import { resetForRetry, runPublish } from '../core/publisher/publish-service.js'
import {
  applySchedulePlan,
  buildSchedulePlan,
  clearSchedules,
  findClearable,
} from '../core/scheduling/schedule-service.js'
import { UserError } from '../core/utils/errors.js'
import { nowIso } from '../core/utils/time.js'
import { Publisher, type PublisherOptions } from './context.js'
import {
  connectWithToken,
  directView,
  disconnectInstagram,
  InstagramLoginController,
  instagramMaxSeconds,
  instagramMode,
  instagramReady,
  saveDirectSettings,
} from './instagram-direct.js'
import { planPostNow, setPostNow } from './post-now.js'
import { listSeries, saveSeries, seriesDetail, seriesSchedule, shiftTimes } from './series.js'
import { checkStorage, storageUsage } from './video-storage.js'
import { LoginController } from './login.js'
import {
  freeInstagramSlots,
  getVideoRow,
  normaliseTags,
  patchVideo,
  planView,
  retimePost,
  scheduleOptions,
} from './operations.js'
import {
  adoptReelCliPage,
  importFromReelCli,
  previewReelCliImport,
  type SecretReader,
} from './reel-cli-import.js'
import { MOCK_IG, MOCK_PAGE } from './mock-meta.js'
import { registerExportPart } from './register-export.js'
import { Scheduler } from './scheduler.js'
import {
  startAddVideos,
  startBackup,
  startInsights,
  startInstagramCycle,
  startPublish,
  startRecheck,
  startReconcile,
  startScan,
  startValidate,
} from './tasks.js'
import * as views from './views.js'
import { analytics, analyticsCsv } from './analytics.js'
import { labelChanges, pushBack } from './catch-up.js'
import { listBackups, performRestore, restorePreview } from './backups.js'
import { exportSettings, importSettings } from './settings-file.js'
import { liveAnnouncer, notificationPrefs, saveNotificationPrefs } from './notifications.js'
import { pruneJobs } from './job-maintenance.js'
import { search } from './search.js'

type Handlers = {
  [M in PublishingMethod]: (p: PublishingParams<M>) => Promise<PublishingResults[M]> | PublishingResults[M]
}

export interface ServiceOptions extends PublisherOptions {
  /** Start the background scheduler (off in most tests). */
  scheduler?: boolean
  /** Reads reel-cli's secrets during the import (tests pass a fake; never the real keychain). */
  readReelCliSecret?: SecretReader
  /**
   * Real Meta: forget a mock Page / Instagram account left in this data by an older build, whose mock
   * mode wrote into the real publishing folder (it has its own folder now).
   */
  purgeMockLeftovers?: boolean
  /**
   * Closes this service, runs `swap` on the closed publishing data, and opens a new service on it (the
   * publisher process does this; tests pass their own). Restoring a backup needs it.
   */
  reopen?: (swap: () => Promise<void>) => Promise<void>
}

/** The publisher's whole API: one handler per call the window can make, and main's own requests. */
export class PublishingService {
  readonly pub: Publisher
  readonly login: LoginController
  readonly instagramLogin: InstagramLoginController
  readonly scheduler: Scheduler
  private readonly handlers: Handlers

  constructor(private readonly opts: ServiceOptions) {
    this.pub = new Publisher(opts)
    if (opts.purgeMockLeftovers) purgeMockLeftovers(this.pub)
    this.login = new LoginController(this.pub)
    this.instagramLogin = new InstagramLoginController(this.pub)
    this.scheduler = new Scheduler(this.pub)
    const interrupted = this.pub.jobs.markInterrupted()
    if (interrupted.some((j) => ['publish', 'reconcile', 'instagram-cycle'].includes(j.kind))) {
      // Anything cut short is checked with Meta before anything new is sent.
      this.pub.settings.set('app.lastReconcileAt', null)
      this.pub.audit(
        'scheduler',
        'interrupted',
        `${interrupted.length} job(s) were interrupted when the app stopped`,
      )
    }
    // Old finished jobs (and their timelines) go; the newest 200 always stay.
    pruneJobs(this.pub)
    this.handlers = this.buildHandlers()
    if (opts.scheduler) this.scheduler.start()
  }

  /** A call from the window: validated here too (main validated it first). Errors come back readable. */
  async call(method: string, params: unknown): Promise<CallResult<unknown>> {
    try {
      if (!(method in PUBLISHING_CALLS)) throw new UserError(`Unknown publishing call: ${method}`)
      const m = method as PublishingMethod
      const parsed = PUBLISHING_CALLS[m].parse(params ?? {}) as never
      const handler = this.handlers[m] as (p: never) => unknown
      return { ok: true, value: await handler(parsed) }
    } catch (err) {
      return failure(err)
    }
  }

  async main<M extends keyof MainRequests>(method: M, params: MainRequests[M]): Promise<CallResult<unknown>> {
    try {
      if (method === 'registerExportPart') {
        const r = params as MainRequests['registerExportPart']
        const id = this.pub.jobs.start(
          {
            kind: 'register-export',
            title: `Register part ${r.part.index}/${r.part.total} of ${r.projectName}`,
            startedBy: 'export',
            params: { project: r.projectRel, run: r.runId, part: r.part.index },
          },
          () => registerExportPart(this.pub, r),
        )
        return { ok: true, value: { jobId: id } }
      }
      if (method === 'shutdown') {
        await this.shutdown()
        return { ok: true, value: null }
      }
      throw new UserError(`Unsupported request: ${method}`)
    } catch (err) {
      return failure(err)
    }
  }

  /**
   * Catch-up for Facebook posts that missed their time without being sent to Facebook: move them to the
   * next free slots (suggested), post them spaced out (one every gap, from 30 minutes), or skip them.
   */
  private catchUpFacebook(p: PublishingParams<'catchUp'>): PublishingResults['catchUp'] {
    const { pub } = this
    const overdue = views.overdueFacebook(pub).filter((v) => p.ids.includes(v.id))
    const changes: Array<{ videoId: number; at: string | null }> = []
    if (p.action === 'skip') for (const v of overdue) changes.push({ videoId: v.id, at: null })
    else if (p.action === 'reschedule') {
      const plan = buildSchedulePlan(
        pub.db,
        // A half-done upload is retimed too; it keeps its state and resumes.
        {
          ...scheduleOptions(pub, { ids: overdue.map((v) => v.id), reset: true }),
          alsoStates: ['UPLOADING'],
        },
      )
      const at = new Map(plan.rows.map((r) => [r.id, r.at.toISOString()]))
      for (const v of overdue) changes.push({ videoId: v.id, at: at.get(v.id) ?? null })
    } else {
      const gap = Math.max(pub.config().publishing.minUploadGapSeconds * 1000, 15 * 60_000)
      // Facebook wants the whole upload in 10 minutes before the time: half an hour leaves room for it.
      const start = pub.now().getTime() + 30 * 60_000
      overdue.forEach((v, i) => changes.push({ videoId: v.id, at: new Date(start + i * gap).toISOString() }))
    }
    if (p.apply) {
      // All or nothing: a change meanwhile leaves every post as it was.
      runInTransaction(pub.db, () => {
        for (const v of overdue) {
          const at = changes.find((c) => c.videoId === v.id)?.at ?? null
          if (!at && p.action !== 'skip') continue // no free slot found: left as it is, never skipped silently
          const ok = at
            ? updateVideoIfVersion(pub.db, v.id, v.version, {
                scheduledAt: at,
                // A half-done upload keeps its state: the next run resumes it rather than starting over.
                state: v.state === 'UPLOADING' ? 'UPLOADING' : 'READY',
                nextAttemptAt: null,
              })
            : updateVideoIfVersion(pub.db, v.id, v.version, {
                action: 'SKIP',
                state: stateAfterActionChange(v.state, 'SKIP'),
              })
          if (!ok)
            throw new UserError(`#${v.id} ${v.filename} changed meanwhile; nothing was saved. Try again.`)
        }
      })
      pub.audit('you', 'catch-up', `${overdue.length} overdue Facebook post(s): ${p.action}`, {
        platform: 'facebook',
      })
      pub.videosChanged(overdue.map((v) => v.id))
    }
    return { changes, applied: p.apply }
  }

  async shutdown(): Promise<void> {
    this.scheduler.stop()
    liveAnnouncer(this.pub).flush()
    this.login.cancel()
    this.pub.jobs.cancelAll()
    await Promise.race([this.pub.jobs.idle(), new Promise((r) => setTimeout(r, 10_000))])
    this.pub.close()
  }

  private accounts(): AccountsView {
    const { pub } = this
    const c = pub.config().facebook
    const page = pub.page()
    const ig = storedInstagramAccount(pub.db)
    return {
      facebook: {
        appConfigured: Boolean(c.appId && c.appSecret),
        connected: Boolean(page),
        keyringLocked: pub.keyringLocked(),
        pageId: page?.pageId ?? getAppState(pub.db, 'page_id') ?? null,
        pageName: page?.pageName ?? getAppState(pub.db, 'page_name') ?? null,
        tokenStore: pub.store.kind,
        checkedAt: getAppState(pub.db, 'token_checked_at') ?? null,
      },
      instagram: {
        connected: Boolean(ig),
        username: ig?.username ?? null,
        igUserId: ig?.igUserId ?? null,
        via: instagramMode(pub),
        ready: instagramReady(pub),
        tokenExpiresAt:
          instagramMode(pub) === 'direct' ? (getAppState(pub.db, 'instagram_token_expires') ?? null) : null,
        maxSeconds: instagramMaxSeconds(pub),
      },
      login: this.login.current(),
      instagramLogin: this.instagramLogin.current(),
      analyticsGranted: pub.settings.get('app.analyticsGranted') === 'true',
    }
  }

  private buildHandlers(): Handlers {
    const { pub } = this
    const changed = (ids: number[]) => pub.videosChanged(ids)
    return {
      overview: () => views.overview(pub, this.scheduler.state()),
      health: async () =>
        runChecks({ config: pub.config(), handle: pub.handle, tokenStore: pub.store, ...mediaBinaries() }),
      listVideos: (p) => views.listVideos(pub, p.filter, p.cursor, p.limit, p.sort),
      getVideo: (p) => views.videoDetail(pub, p.id),
      updateVideo: (p) => {
        const v = getVideoRow(pub, p.id)
        patchVideo(pub, v, p.patch, p.version)
        pub.audit('you', 'edited', `Edited #${v.id} ${v.filename}`, { videoId: v.id })
        changed([v.id])
        const [summary] = views.summaries(pub, [v.id])
        if (!summary) throw new UserError(`Video #${p.id} not found.`)
        return summary
      },
      bulkUpdate: (p) => {
        const skipped: Array<{ id: number; reason: string }> = []
        let updated = 0
        for (const id of p.ids) {
          try {
            const v = getVideoRow(pub, id)
            patchVideo(pub, v, p.patch, v.version)
            updated += 1
          } catch (err) {
            skipped.push({ id, reason: (err as Error).message })
          }
        }
        if (updated) pub.audit('you', 'edited', `Edited ${updated} video(s) at once`)
        changed(p.ids)
        return { updated, skipped }
      },
      addVideos: (p) => ({ jobId: startAddVideos(pub, p.paths, p.copy) }),
      scanFolder: (p) => ({ jobId: startScan(pub, p.dir) }),
      recheck: (p) => ({ jobId: startRecheck(pub, p.ids) }),
      validate: (p) => ({ jobId: startValidate(pub, p.ids) }),
      schedulePreview: (p) =>
        planView(pub.db, buildSchedulePlan(pub.db, scheduleOptions(pub, p)), instagramMaxSeconds(pub)),
      scheduleApply: (p) => {
        const plan = buildSchedulePlan(pub.db, scheduleOptions(pub, p))
        applySchedulePlan(pub.db, plan)
        if (plan.rows.length) pub.audit('you', 'scheduled', `Auto-scheduled ${plan.rows.length} video(s)`)
        changed(plan.rows.map((r) => r.id))
        return planView(pub.db, plan, instagramMaxSeconds(pub))
      },
      scheduleClear: (p) => {
        const rows = findClearable(pub.db, { ids: p.ids })
        const cleared = clearSchedules(pub.db, rows)
        if (cleared) pub.audit('you', 'unscheduled', `Cleared the schedule of ${cleared} video(s)`)
        changed(rows.map((r) => r.id))
        return { cleared }
      },
      exportCsv: (p) => {
        const rows = pub.db
          .select()
          .from(videos)
          .orderBy(asc(videos.id))
          .all()
          .filter((v) => p.all || v.state !== 'PUBLISHED')
        const ig = new Map(listPosts(pub.db, 'instagram').map((x) => [x.videoId, x]))
        return { csv: renderCsv(rows, pub.config().publishing.timezone, ig), rows: rows.length }
      },
      importCsv: (p) => {
        const plan = planImport(pub.db, p.text, {
          timezone: pub.config().publishing.timezone,
          now: pub.now(),
          force: p.force ?? false,
          reelMaxDurationS: pub.config().publishing.reelMaxDurationS,
          instagramMaxS: instagramMaxSeconds(pub),
        })
        const errors = plan.errors.map((e) => ({ row: e.row, videoId: e.id, messages: e.messages }))
        const apply =
          !p.dryRun &&
          (!errors.length || p.partial === true) &&
          (plan.changes.length > 0 || plan.igChanges.length > 0)
        if (apply) {
          applyImport(pub.db, plan.changes, plan.igChanges)
          pub.audit(
            'you',
            'csv-import',
            `CSV import: ${plan.changes.length} video(s), ${plan.igChanges.length} Instagram post(s) changed`,
          )
          changed([...plan.changes.map((c) => c.id), ...plan.igChanges.map((c) => c.videoId)])
        }
        return {
          rows: plan.total,
          changed: plan.changes.length,
          instagramChanged: plan.igChanges.length,
          errors,
          applied: apply,
        }
      },
      publishPreview: async (p) => {
        const page = pub.requirePage()
        const report = p.postNow
          ? { items: await planPostNow(pub, p.ids ?? []), pendingReconcile: [] }
          : await runPublish(pub.publisherDeps({ now: 0, scheduled: 0 }), {
              config: pub.config(),
              ids: p.ids,
              draft: p.draft,
              dryRun: true,
            })
        const items: PublishPlanItem[] = report.items.map((i) => ({
          videoId: i.video.id,
          filename: i.video.filename,
          target: i.video.publishTarget,
          decision:
            i.decision.kind === 'schedule'
              ? { kind: 'schedule', at: i.decision.at.toISOString() }
              : i.decision.kind === 'hold'
                ? { kind: 'hold', reason: i.decision.reason, until: i.decision.until?.toISOString() ?? null }
                : i.decision,
        }))
        const planned = new Set(items.map((i) => i.videoId))
        const leftOut: PublishPlan['leftOut'] = []
        for (const id of p.ids ?? []) {
          if (planned.has(id)) continue
          const v = pub.db.select().from(videos).where(eq(videos.id, id)).get()
          if (v) leftOut.push({ videoId: id, filename: v.filename, reason: leftOutReason(v) })
        }
        return {
          pageLabel: page.pageName ? `"${page.pageName}"` : `Page ${page.pageId}`,
          leftOut,
          items,
          pendingReconcile: report.pendingReconcile.length,
          submits: items.filter((i) => ['now', 'schedule', 'draft'].includes(i.decision.kind)).length,
        }
      },
      publish: (p) => {
        pub.requirePage()
        if (isPublishingPaused(pub.db))
          throw new UserError('Facebook publishing is paused. Review the Page, then Resume publishing.')
        // Confirmed: only now does the plan change, in the same step as the run that sends it.
        if (p.postNow) setPostNow(pub, p.ids ?? [], p.idempotencyKey)
        return {
          jobId: startPublish(pub, {
            ids: p.ids,
            draft: p.draft,
            concurrency: p.concurrency,
            startedBy: 'you',
            idempotencyKey: p.idempotencyKey,
          }),
        }
      },
      reconcile: () => ({ jobId: startReconcile(pub, 'you') }),
      retry: (p) => {
        // A post Facebook no longer has may be live already: never retried in bulk, only when asked for.
        const lost = pub.db
          .select()
          .from(videos)
          .where(eq(videos.state, 'FAILED'))
          .all()
          .filter((v) => isLostPost(v) && (!p.ids || p.ids.includes(v.id)))
          .map((v) => v.id)
        const rows = resetForRetry(pub.db, {
          ids: p.ids,
          includeDrafts: p.drafts,
          confirmLost: p.confirmLost,
        })
        if (rows.length) pub.audit('you', 'retry', `Reset ${rows.length} video(s) for publishing`)
        changed(rows.map((r) => r.id))
        return { reset: rows.length, lost: p.confirmLost ? 0 : lost.length }
      },
      resumePublishing: () => {
        if (!isPublishingPaused(pub.db)) return { resumed: false }
        const reason = getAppState(pub.db, 'paused_reason')
        setAppState(pub.db, 'publishing_paused', 'false')
        deleteAppState(pub.db, 'paused_reason')
        pub.audit('you', 'resumed', `Facebook publishing resumed${reason ? ` (was paused: ${reason})` : ''}`)
        pub.emit({ type: 'settings' })
        changed([])
        return { resumed: true }
      },
      calendar: (p) => views.calendar(pub, p.from, p.to),
      instagramStatus: () => views.instagramStatus(pub),
      instagramPlan: (p) => {
        const r = planInstagramFromFacebook(pub.db, {
          now: pub.now(),
          offsetMinutes: p.offsetMinutes,
          ids: p.ids,
          apply: p.apply,
          instagramMaxS: instagramMaxSeconds(pub),
        })
        const planned = r.planned.filter((x) => x.change !== 'unchanged')
        if (p.apply && planned.length) {
          pub.audit(
            'you',
            'instagram-plan',
            `Planned ${planned.length} Instagram post(s) from the Facebook schedule`,
          )
          changed(planned.map((x) => x.video.id))
        }
        return {
          planned: planned.length,
          skipped: r.skipped.map((s) => ({ videoId: s.video.id, reason: s.reason })),
          applied: p.apply,
        }
      },
      instagramSchedule: (p) => {
        // Instagram on its own: each video gets the next free Instagram slot (Reel slots, daily limit),
        // independent of Facebook.
        const posts = new Map(listPosts(pub.db, 'instagram').map((x) => [x.videoId, x]))
        const igMax = instagramMaxSeconds(pub)
        const rows: PublishingResults['instagramSchedule']['rows'] = []
        const skipped: PublishingResults['instagramSchedule']['skipped'] = []
        const candidates = pub.db
          .select()
          .from(videos)
          .orderBy(asc(videos.filename), asc(videos.id))
          .all()
          .filter((v) => (p.ids ? p.ids.includes(v.id) : true))
        const chosen: typeof candidates = []
        for (const v of candidates) {
          const post = posts.get(v.id)
          const why = !v.mediaInfo
            ? 'not measured yet'
            : instagramBlockers(v.mediaInfo, v.fileSize, igMax).join('; ') ||
              (post && !['NEW', 'READY', 'HELD', 'FAILED'].includes(post.state)
                ? 'already on Instagram'
                : post && isLostPost(post)
                  ? 'it may be live on Instagram already: check, then Retry it'
                  : post?.action === 'SKIP' && !p.ids
                    ? 'skipped'
                    : post?.scheduledAt && !p.reset
                      ? 'already has an Instagram time'
                      : '')
          if (why) {
            if (p.ids) skipped.push({ videoId: v.id, filename: v.filename, reason: why })
            continue
          }
          chosen.push(v)
        }
        const exclude = chosen.flatMap((v) => (posts.get(v.id) ? [posts.get(v.id)!.id] : []))
        const slots = freeInstagramSlots(pub, chosen.length, p.from ? new Date(p.from) : undefined, exclude)
        chosen.forEach((v, i) => {
          const at = slots[i]
          if (at) rows.push({ videoId: v.id, filename: v.filename, at: at.toISOString() })
          else skipped.push({ videoId: v.id, filename: v.filename, reason: 'no free slot' })
        })
        if (p.apply) {
          for (const r of rows) {
            const values = {
              action: 'SCHEDULE' as const,
              scheduledAt: r.at,
              state: 'READY' as const,
              lastError: null,
            }
            const post = posts.get(r.videoId)
            // A failed one starts over: what is left of its last try must not hold it back.
            if (post)
              updatePost(pub.db, post.id, { ...(post.state === 'FAILED' ? POST_RESET : {}), ...values })
            else insertPost(pub.db, { videoId: r.videoId, platform: 'instagram', ...values })
          }
          if (rows.length) {
            pub.audit('you', 'instagram-plan', `Scheduled ${rows.length} Instagram post(s) in free slots`, {
              platform: 'instagram',
            })
            changed(rows.map((r) => r.videoId))
          }
        }
        return { rows, skipped, applied: p.apply }
      },
      listSeries: () => listSeries(pub),
      seriesDetail: (p) => seriesDetail(pub, p.key),
      saveSeries: (p) => {
        const r = saveSeries(pub, p)
        pub.emit({ type: 'settings' })
        return r
      },
      seriesSchedule: (p) => seriesSchedule(pub, p),
      shiftTimes: (p) => shiftTimes(pub, p),
      instagramRunCycle: (p) => {
        const overdue = new Set(views.overdueInstagram(pub).map((x) => x.videoId))
        const ids = (p.ids ?? listPosts(pub.db, 'instagram').map((x) => x.videoId)).filter(
          (id) => !overdue.has(id),
        )
        return { jobId: startInstagramCycle(pub, { ids, startedBy: 'you' }) }
      },
      instagramRetry: (p) => {
        const lost = listPosts(pub.db, 'instagram').filter(
          (x) => x.state === 'FAILED' && isLostPost(x) && (!p.ids || p.ids.includes(x.videoId)),
        )
        const failed = resetPostsForRetry(pub.db, { ids: p.ids, confirmLost: p.confirmLost })
        if (failed.length)
          pub.audit('you', 'retry', `Reset ${failed.length} Instagram post(s)`, { platform: 'instagram' })
        changed(failed.map((x) => x.videoId))
        return { reset: failed.length, lost: p.confirmLost ? 0 : lost.length }
      },
      instagramResume: () => {
        if (!isInstagramPaused(pub.db)) return { resumed: false }
        setAppState(pub.db, 'instagram_paused', 'false')
        deleteAppState(pub.db, 'instagram_paused_reason')
        pub.audit('you', 'resumed', 'Instagram publishing resumed', { platform: 'instagram' })
        // The Instagram screen's "paused" banner follows settings events.
        pub.emit({ type: 'settings' })
        changed([])
        return { resumed: true }
      },
      catchUp: (p) =>
        labelChanges(
          pub,
          ((): PublishingResults['catchUp'] => {
            if (p.action === 'push-back') return pushBack(pub, p.platform ?? 'instagram', p.ids, p.apply)
            if (p.platform === 'facebook') return this.catchUpFacebook(p)
            const overdue = views.overdueInstagram(pub).filter((x) => p.ids.includes(x.videoId))
            const changes: Array<{ videoId: number; at: string | null }> = []
            if (p.action === 'skip') for (const x of overdue) changes.push({ videoId: x.videoId, at: null })
            else if (p.action === 'reschedule') {
              const slots = freeInstagramSlots(
                pub,
                overdue.length,
                undefined,
                overdue.map((x) => x.id),
              )
              overdue.forEach((x, i) =>
                changes.push({ videoId: x.videoId, at: slots[i]?.toISOString() ?? null }),
              )
            } else {
              // Post now, spaced: one every gap (at least 15 minutes), starting in 10 minutes.
              const gap = Math.max(pub.config().publishing.minUploadGapSeconds * 1000, 15 * 60_000)
              const start = pub.now().getTime() + 10 * 60_000
              overdue.forEach((x, i) =>
                changes.push({ videoId: x.videoId, at: new Date(start + i * gap).toISOString() }),
              )
            }
            if (p.apply) {
              // All or nothing: a post that changed meanwhile (prepared, posted) leaves them all as they were.
              runInTransaction(pub.db, (tx) => {
                for (const x of overdue) {
                  const c = changes.find((ch) => ch.videoId === x.videoId)
                  if (!c) continue
                  if (!c.at && p.action !== 'skip') continue // no free slot found: left as it is, never skipped silently
                  const ok =
                    p.action === 'skip'
                      ? retimePost(tx, x, { action: 'SKIP', state: 'SKIPPED' })
                      : retimePost(tx, x, { scheduledAt: c.at })
                  if (!ok)
                    throw new UserError(`#${x.videoId} changed meanwhile; nothing was saved. Try again.`)
                }
              })
              pub.audit('you', 'catch-up', `${overdue.length} overdue Instagram post(s): ${p.action}`, {
                platform: 'instagram',
              })
              changed(overdue.map((x) => x.videoId))
            }
            return { changes, applied: p.apply }
          })(),
        ),
      listJobs: (p) => pub.jobs.list(p.limit, p.filter, p.before),
      rerunJob: (p) => {
        const job = pub.jobs.get(p.id)
        if (!job) throw new UserError('That job is gone.')
        if (!(RERUNNABLE_JOBS as readonly string[]).includes(job.kind))
          throw new UserError(`“${job.title}” can’t be run again here; only checks, backups and syncs can.`)
        if (job.status === 'running' || job.status === 'queued') throw new UserError('It is still running.')
        const again = (pub.jobs.params(p.id) as { ids?: number[] } | null)?.ids
        switch (job.kind) {
          case 'backup':
            return { jobId: startBackup(pub, 'you', 'manual') }
          case 'insights-sync':
            return { jobId: startInsights(pub, 'you') }
          case 'reconcile':
            return { jobId: startReconcile(pub, 'you', again) }
          case 'recheck':
            return { jobId: startRecheck(pub, again) }
          default:
            return { jobId: startValidate(pub, again) }
        }
      },
      search: (p) => search(pub, p.q),
      getJob: (p) => pub.jobs.detail(p.id),
      cancelJob: (p) => ({ cancelled: pub.jobs.cancel(p.id) }),
      activity: (p) => views.activity(pub, p),
      settings: () => pub.settings.view(),
      updateSettings: (p) => {
        const reelMax = pub.config().publishing.reelMaxDurationS
        const problems = pub.settings.update(p.values, p.appSecret)
        if (!problems.length) {
          pub.audit('you', 'settings', 'Publishing settings changed')
          // A new Reel length re-decides Reel or Page video for the videos you didn't pin by hand.
          const reelMaxDurationS = pub.config().publishing.reelMaxDurationS
          if (reelMaxDurationS !== reelMax) {
            const r = recheckVideos(pub.db, { reelMaxDurationS })
            if (r.targetChanged.length)
              pub.audit(
                'you',
                'recheck',
                `Reel max length is now ${reelMaxDurationS} s: ${r.targetChanged.length} video(s) changed between Reel and Page video`,
              )
          }
          pub.emit({ type: 'settings' })
          pub.emit({ type: 'scheduler', scheduler: this.scheduler.state() })
          changed([])
        }
        return { ok: !problems.length, problems }
      },
      accounts: () => this.accounts(),
      connectFacebook: (p) => this.login.start(p),
      choosePage: (p) => this.login.choosePage(p.pageId),
      cancelLogin: () => this.login.cancel(),
      verifyFacebook: async () => {
        const page = pub.requirePage()
        const report = await verifyPageToken(pub.client(), pub.appCredentials(), page)
        if (report.ok) setAppState(pub.db, 'token_checked_at', nowIso())
        return {
          ok: report.ok,
          type: report.type ?? null,
          expires:
            report.expires === 'never' ? 'never' : report.expires ? report.expires.toISOString() : null,
          scopes: report.scopes,
          problems: report.problems,
        }
      },
      disconnectFacebook: () => {
        logout(pub.db, pub.store, getAppState(pub.db, 'page_id'))
        // An Instagram account linked through the Page goes with it; a direct login stays connected.
        if (instagramMode(pub) === 'page') disconnectInstagram(pub)
        pub.audit('you', 'disconnected', 'Disconnected the Facebook Page')
        pub.emit({ type: 'settings' })
        changed([])
        return this.accounts()
      },
      connectInstagram: async () => {
        const page = pub.requirePage()
        await linkInstagramAccount(pub.db, pub.client(), page)
        // Linked through the Page from now on (replaces a direct login, whose token is dropped).
        if (getAppState(pub.db, 'instagram_login') === 'direct') pub.store.delete('instagram-user')
        setAppState(pub.db, 'instagram_login', 'page')
        deleteAppState(pub.db, 'instagram_token_expires')
        pub.audit('you', 'instagram-connected', 'Instagram connected', { platform: 'instagram' })
        // Open screens (the Instagram screen's own layout) follow, as they do on disconnect.
        pub.emit({ type: 'settings' })
        changed([])
        return this.accounts()
      },
      instagramDirect: () => directView(pub),
      saveInstagramDirect: (p) => {
        const problems = saveDirectSettings(pub, p)
        if (!problems.length) {
          pub.audit('you', 'settings', 'Instagram direct login / storage settings saved', {
            platform: 'instagram',
          })
          pub.emit({ type: 'settings' })
          // Storage decides how long an Instagram Reel can be: the video views change with it.
          if (p.storage) pub.videosChanged([])
        }
        return { ok: !problems.length, problems, view: directView(pub) }
      },
      testStorage: () => checkStorage(pub),
      storageUsage: (p) => storageUsage(pub, p.clean),
      connectInstagramDirect: () => this.instagramLogin.start(),
      cancelInstagramLogin: () => this.instagramLogin.cancel(),
      connectInstagramToken: async (p) => {
        const { username } = await connectWithToken(pub, p.token)
        pub.audit(
          'you',
          'instagram-connected',
          `Instagram @${username ?? '?'} connected (direct login, pasted token)`,
          {
            platform: 'instagram',
          },
        )
        pub.emit({ type: 'settings' })
        changed([])
        return this.accounts()
      },
      disconnectInstagram: () => {
        disconnectInstagram(pub)
        pub.audit('you', 'disconnected', 'Disconnected Instagram', { platform: 'instagram' })
        pub.emit({ type: 'settings' })
        changed([])
        return this.accounts()
      },
      scheduler: () => this.scheduler.state(),
      setScheduler: (p) => {
        if (p.paused !== undefined) this.scheduler.setPaused(p.paused)
        if (p.autopilot !== undefined) {
          pub.settings.update({ AUTOPILOT: p.autopilot ? 'on' : 'off' })
          pub.audit('you', 'autopilot', `Autopilot ${p.autopilot ? 'on' : 'off'}`)
        }
        const s = this.scheduler.state()
        pub.emit({ type: 'scheduler', scheduler: s })
        return s
      },
      analytics: (p) => analytics(pub, p.days),
      analyticsCsv: (p) => analyticsCsv(pub, p.days),
      syncInsights: () => ({ jobId: startInsights(pub, 'you') }),
      captionTemplates: () =>
        pub.db
          .select()
          .from(captionTemplates)
          .orderBy(asc(captionTemplates.name))
          .all()
          .map((t) => ({ id: t.id, name: t.name, caption: t.caption, hashtags: t.hashtags ?? [] })),
      saveCaptionTemplate: (p) => {
        const values = { name: p.name.trim(), caption: p.caption, hashtags: normaliseTags(p.hashtags) }
        const row = p.id
          ? pub.db.update(captionTemplates).set(values).where(eq(captionTemplates.id, p.id)).returning().get()
          : pub.db.insert(captionTemplates).values(values).returning().get()
        if (!row) throw new UserError('Template not found.')
        return { id: row.id, name: row.name, caption: row.caption, hashtags: row.hashtags ?? [] }
      },
      deleteCaptionTemplate: (p) => ({
        deleted: pub.db.delete(captionTemplates).where(eq(captionTemplates.id, p.id)).run().changes > 0,
      }),
      hashtagSets: () =>
        pub.db
          .select()
          .from(hashtagSets)
          .orderBy(asc(hashtagSets.name))
          .all()
          .map((s) => ({ id: s.id, name: s.name, hashtags: s.hashtags })),
      saveHashtagSet: (p) => {
        const values = { name: p.name.trim(), hashtags: normaliseTags(p.hashtags) }
        const row = p.id
          ? pub.db.update(hashtagSets).set(values).where(eq(hashtagSets.id, p.id)).returning().get()
          : pub.db.insert(hashtagSets).values(values).returning().get()
        if (!row) throw new UserError('Hashtag set not found.')
        return { id: row.id, name: row.name, hashtags: row.hashtags }
      },
      deleteHashtagSet: (p) => ({
        deleted: pub.db.delete(hashtagSets).where(eq(hashtagSets.id, p.id)).run().changes > 0,
      }),
      useReelCliPage: async (p) => {
        const r = await adoptReelCliPage(pub, p.path, this.opts.readReelCliSecret)
        pub.audit('you', 'facebook-connected', `Connected to Page "${r.pageName}" (from reel-cli)`)
        pub.emit({ type: 'settings' })
        changed([])
        return this.accounts()
      },
      reelCliImportPreview: (p) => previewReelCliImport(pub, p.path, this.opts.readReelCliSecret),
      importFromReelCli: (p) => ({
        jobId: pub.jobs.start(
          { kind: 'reel-cli-import', title: 'Import from reel-cli', startedBy: 'import', params: p },
          (ctx) =>
            importFromReelCli(pub, ctx, {
              path: p.path,
              copyVideos: p.copyVideos,
              readSecret: this.opts.readReelCliSecret,
            }),
        ),
      }),
      projectPublishing: (p) => views.projectPublishing(pub, p.project),
      eventsSince: (p) => pub.events.since(p.afterId),
      backupNow: () => ({ jobId: startBackup(pub, 'you', 'manual') }),
      listBackups: () => listBackups(pub.paths.backups, pub.paths.root),
      restoreBackup: async (p) => {
        const file = p.name ? join(pub.paths.backups, p.name) : p.path!
        if (!existsSync(file)) throw new UserError('That backup is gone.')
        const preview = await restorePreview(pub.handle.sqlite, pub.paths, file)
        if (!p.apply) return preview
        const reopen = this.opts.reopen
        if (!reopen) throw new UserError('Restoring isn’t available here.')
        // Nothing may be on its way to Meta: a post sent mid-restore could be forgotten.
        this.scheduler.stop()
        const busy = pub.jobs.active()
        const now = pub.now().toISOString()
        const leased =
          pub.db
            .select()
            .from(videos)
            .all()
            .some((v) => v.lockExpiresAt && v.lockExpiresAt > now) ||
          listPosts(pub.db, 'instagram').some((x) => x.lockExpiresAt && x.lockExpiresAt > now)
        if (busy.length || leased) {
          if (this.opts.scheduler) this.scheduler.start()
          throw new UserError(
            `Wait until ${busy.length ? `“${busy[0]!.title}”${busy.length > 1 ? ` and ${busy.length - 1} more` : ''} finishes` : 'the post being sent is done'}, then restore.`,
          )
        }
        const paths = pub.paths
        let done: Awaited<ReturnType<typeof performRestore>> | undefined
        await reopen(async () => {
          done = await performRestore(paths, file, new Date())
        })
        return { ...preview, applied: true, safety: done?.safety }
      },
      exportSettings: () => exportSettings(pub),
      notifications: () => notificationPrefs(pub),
      setNotifications: (p) => {
        const prefs = saveNotificationPrefs(pub, p)
        pub.emit({ type: 'settings' })
        return prefs
      },
      importSettings: (p) => importSettings(pub, p.content, p.apply),
    }
  }

  /** Videos the window may stream: those in the publishing library (P14). */
  libraryPaths(ids?: number[]): string[] {
    const q = this.pub.db.select({ path: videos.filePath }).from(videos)
    return (ids ? q.where(inArray(videos.id, ids)) : q).all().map((r) => r.path)
  }
}

function failure(err: unknown): CallResult<never> {
  if (err instanceof UserError) return { ok: false, error: err.message, code: 'user' }
  if (err instanceof ZodError)
    return {
      ok: false,
      error: `Invalid request: ${err.issues.map((i) => `${i.path.join('.') || 'params'}: ${i.message}`).join('; ')}`,
      code: 'invalid',
    }
  return { ok: false, error: (err as Error)?.message ?? String(err), code: 'internal' }
}

/** Leftovers of the mock Page and Instagram account from an older build's mock mode (see ServiceOptions). */
function purgeMockLeftovers(pub: Publisher): void {
  const db = pub.db
  if (getAppState(db, 'page_id') === MOCK_PAGE.id) {
    for (const k of ['page_id', 'page_name', 'token_checked_at'] as const) deleteAppState(db, k)
    pub.store.delete(`page:${MOCK_PAGE.id}`)
    pub.settings.set('app.analyticsGranted', null)
  }
  if (getAppState(db, 'instagram_user_id') === MOCK_IG.id)
    for (const k of ['instagram_user_id', 'instagram_username', 'instagram_login'] as const)
      deleteAppState(db, k)
}

/** Why a chosen video isn't in the Facebook publish plan, in the words the screens use. */
function leftOutReason(v: { state: string; action: string | null }): string {
  switch (v.state) {
    case 'PUBLISHED':
      return 'already live on Facebook'
    case 'SCHEDULED':
      return 'already scheduled on Facebook'
    case 'UPLOADING':
    case 'FINISHING':
    case 'PROCESSING':
      return 'being sent to Facebook now'
    case 'FAILED':
      return 'failed earlier: Retry it first'
    case 'DRAFT':
      return 'a private draft: Retry it to publish'
    case 'SKIPPED':
      return 'set not to post on Facebook'
  }
  if (v.action === 'SKIP') return 'set not to post on Facebook'
  if (!v.action) return 'no Facebook time yet: Auto-schedule it or choose Post now'
  return 'not ready'
}

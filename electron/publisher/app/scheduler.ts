import { rmSync } from 'node:fs'
import { inArray } from 'drizzle-orm'
import type { SchedulerState } from '@shared/publishing'
import { isPublishingPaused } from '../core/db/app-state.js'
import { listPosts } from '../core/db/platform-post-repository.js'
import { videos } from '../core/db/schema.js'
import { pruneHistory, pruneNormalized } from '../core/db/prune.js'
import { waitsForConnection } from '../core/domain/states.js'
import { isInstagramPaused, storedInstagramAccount } from '../core/instagram/connect-service.js'
import { instagramReady, refreshDirectTokenIfDue } from './instagram-direct.js'
import { runInstagramCycle } from '../core/instagram/cycle.js'
import { findPendingReconcile, runPublish } from '../core/publisher/publish-service.js'
import { releaseStaleLeases } from '../core/publisher/lease.js'
import { loginOnHold } from './access.js'
import type { Publisher } from './context.js'
import { pruneJobs } from './job-maintenance.js'
import { checkNotifications } from './notifications.js'
import { reelCliWorkerPid } from './reel-cli-import.js'
import { startBackup, startInsights, startInstagramCycle, startPublish, startReconcile } from './tasks.js'
import { overdueInstagram } from './views.js'
import { lockHolder, writeLock } from './worker-lock.js'

const RECONCILE_EVERY_MS = 10 * 60_000
/** After autopilot started a hand-off, the next one waits at least this long. */
const AUTOPILOT_EVERY_MS = 60_000
const INSIGHTS_EVERY_MS = 6 * 3_600_000
const INSIGHTS_RETRY_MS = 3_600_000
const DAY = 86_400_000

/**
 * The background loop that replaces `reel-cli worker`: every WORKER_INTERVAL_SECONDS it prepares and
 * posts Instagram posts that are due, confirms Facebook uploads, and (with autopilot) uploads held
 * videos as the limits free up. Overdue Instagram posts wait for a decision (catch-up rule).
 */
export class Scheduler {
  private timer: NodeJS.Timeout | undefined
  private ticking = false
  private stopped = true
  private lastRunAt: string | null = null
  private nextRunAt: string | null = null
  private lastError: string | null = null
  private blockedBy: string | null = null
  private lastAutopilot = 0
  private lastHousekeeping = 0
  private ownsLock = false
  private leasesChecked = false
  /** Problems already told once (each until it is over). */
  private toldBlocked = false
  private toldKeyring = false

  constructor(private readonly pub: Publisher) {}

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    this.schedule(2_000)
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.nextRunAt = null
    if (this.ownsLock) rmSync(this.pub.paths.workerLock, { force: true })
    this.ownsLock = false
  }

  paused(): boolean {
    return this.pub.settings.get('app.schedulerPaused') === 'true'
  }

  state(): SchedulerState {
    return {
      running: !this.stopped && !this.paused(),
      paused: this.paused(),
      autopilot: this.pub.config().autopilot,
      lastRunAt: this.lastRunAt,
      nextRunAt: this.nextRunAt,
      lastError: this.lastError,
      blockedBy: this.blockedBy,
    }
  }

  setPaused(paused: boolean): void {
    this.pub.settings.set('app.schedulerPaused', paused ? 'true' : null)
    this.pub.audit(
      'you',
      paused ? 'scheduler-paused' : 'scheduler-resumed',
      paused ? 'Background publishing paused' : 'Background publishing running',
    )
    this.changed()
    if (!paused) this.schedule(500)
  }

  /** Runs one pass now (tests, and after settings change). */
  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      this.blockedBy = this.checkLocks()
      this.tellBlocked()
      if (!this.blockedBy && !this.leasesChecked) {
        // This is the only publisher here, so a lease of another run is a dead one: the post it held
        // goes on now, not in half an hour.
        this.leasesChecked = true
        releaseStaleLeases(this.pub.db, this.pub.owner)
      }
      if (this.paused()) return
      if (this.blockedBy) {
        // Nothing is sent, but posts missing their time are still told (often there is no window open).
        checkNotifications(this.pub)
        return
      }
      // Each step on its own: one failing (say, Instagram) must not stop the others (say, Facebook
      // autopilot) for as long as it keeps failing.
      const errors: string[] = []
      const step = async (name: string, fn: () => unknown) => {
        try {
          await fn()
        } catch (err) {
          errors.push(`${name}: ${(err as Error).message}`)
          this.pub.logger.error(
            { op: 'scheduler', step: name, error: (err as Error).message },
            'scheduler step failed',
          )
        }
      }
      await step('housekeeping', () => this.housekeeping())
      await step('reconcile', () => this.reconcile())
      await step('instagram login', () => this.refreshInstagramToken())
      await step('instagram', () => this.instagram())
      await step('autopilot', () => this.autopilot())
      await step('insights', () => this.insights())
      await step('notifications', () => checkNotifications(this.pub))
      await step('keyring', () => this.tellKeyring())
      this.lastError = errors.length ? errors.join('; ') : null
    } catch (err) {
      this.lastError = (err as Error).message
      this.pub.logger.error({ op: 'scheduler', error: this.lastError }, 'scheduler pass failed')
    } finally {
      this.lastRunAt = this.pub.now().toISOString()
      this.ticking = false
      // The data may have closed meanwhile (a restore, quitting): nothing to tell then.
      if (!this.stopped) this.changed()
    }
  }

  private schedule(ms: number): void {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.nextRunAt = new Date(Date.now() + ms).toISOString()
    this.timer = setTimeout(() => {
      void this.tick()
        .catch((err: unknown) => console.error('[publisher] scheduler pass:', err))
        .finally(() => {
          if (!this.stopped) this.schedule(this.pub.config().publishing.workerIntervalSeconds * 1000)
        })
    }, ms)
  }

  private changed(): void {
    this.pub.emit({ type: 'scheduler', scheduler: this.state() })
  }

  /** One publisher per workspace, and never next to reel-cli's worker. */
  private checkLocks(): string | null {
    const reelCli = this.pub.settings.get('app.reelCliPath')
    if (reelCli) {
      const pid = reelCliWorkerPid(reelCli)
      if (pid !== null) return `reel-cli's worker is running (pid ${pid})`
    }
    if (!this.ownsLock) {
      const lock = this.pub.paths.workerLock
      const other = lockHolder(lock)
      if (other) return `another Reel Studio is publishing from this workspace (pid ${other.pid})`
      writeLock(lock)
      this.ownsLock = true
    }
    return null
  }

  /** In the tray nobody sees the message on Home: say once that scheduled posts are on hold. */
  private tellBlocked(): void {
    if (this.blockedBy && !this.toldBlocked)
      this.pub.notify('Scheduled posts are on hold', `Not posting now: ${this.blockedBy}.`, 'warn', {
        screen: 'home',
      })
    this.toldBlocked = Boolean(this.blockedBy)
  }

  /** The login is in a keyring that can't be opened: nothing can be posted until it is unlocked. */
  private tellKeyring(): void {
    const locked = this.pub.keyringLocked()
    if (locked && !this.toldKeyring)
      this.pub.notify(
        'Unlock your keyring to keep posting',
        'Your Facebook and Instagram logins are in the system keyring, which is locked or not ready. Reel Studio tries again by itself.',
        'warn',
        { screen: 'home' },
      )
    this.toldKeyring = locked
  }

  private reconcile(): void {
    if (!this.pub.page() || loginOnHold(this.pub, 'facebook')) return
    if (this.pub.jobs.isActive('reconcile') || this.pub.jobs.isActive('publish')) return
    const last = Date.parse(this.pub.settings.get('app.lastReconcileAt') ?? '') || 0
    if (Date.now() - last < RECONCILE_EVERY_MS) return
    if (!findPendingReconcile(this.pub.db, this.pub.now()).length) return
    startReconcile(this.pub, 'scheduler')
  }

  private async instagram(): Promise<void> {
    const { pub } = this
    if (!storedInstagramAccount(pub.db) || !instagramReady(pub) || isInstagramPaused(pub.db)) return
    if (loginOnHold(pub, 'instagram') || pub.jobs.isActive('instagram-cycle')) return
    const overdue = new Set(overdueInstagram(pub).map((p) => p.videoId))
    const ids = listPosts(pub.db, 'instagram')
      .filter((p) => !overdue.has(p.videoId))
      .map((p) => p.videoId)
    if (!ids.length) return
    const preview = await runInstagramCycle(pub.instagramDeps(), { config: pub.config(), ids, dryRun: true })
    if (preview.items.some((i) => i.action !== 'wait'))
      startInstagramCycle(pub, { ids, startedBy: 'scheduler' })
  }

  /** Direct Instagram login: renew the 60-day token well before it runs out (checked every 6 h). */
  private async refreshInstagramToken(): Promise<void> {
    const last = Date.parse(this.pub.settings.get('app.lastInstagramRefreshCheck') ?? '') || 0
    if (Date.now() - last < 6 * 3_600_000) return
    this.pub.settings.set('app.lastInstagramRefreshCheck', new Date().toISOString())
    if ((await refreshDirectTokenIfDue(this.pub)) === 'refreshed')
      this.pub.audit('scheduler', 'instagram-token', 'Instagram login renewed for 60 days', {
        platform: 'instagram',
      })
  }

  /**
   * Autopilot (off by default): planned Facebook posts are sent to Facebook by themselves, so Facebook
   * schedules them natively and they go out at their time even with the app closed; "post now" ones are
   * posted; held ones go up as the daily limits free up. Every hand-off goes through the same publish
   * run (limits, gaps, validation) as Publish plan.
   */
  private async autopilot(): Promise<void> {
    const { pub } = this
    if (!pub.config().autopilot || isPublishingPaused(pub.db) || !pub.page()) return
    if (loginOnHold(pub, 'facebook')) return
    // Checked every tick (a cheap dry run); after a hand-off starts, a pause so a failing upload
    // isn't retried in a tight loop.
    if (pub.jobs.isActive('publish') || Date.now() - this.lastAutopilot < AUTOPILOT_EVERY_MS) return
    const nowMs = pub.now().getTime()
    const due = pub.db
      .select()
      .from(videos)
      // UPLOADING: an upload stopped by a rate limit (nothing public yet) resumes once its wait is over.
      .where(inArray(videos.state, ['READY', 'HELD', 'UPLOADING']))
      .all()
      .filter(
        (v) =>
          (v.action === 'SCHEDULE' || v.action === 'POST_NOW') &&
          (v.state === 'READY' || !v.nextAttemptAt || Date.parse(v.nextAttemptAt) <= nowMs) &&
          !waitsForConnection(v, pub.now()) &&
          (v.state !== 'UPLOADING' || !v.lockExpiresAt || Date.parse(v.lockExpiresAt) < nowMs),
      )
      .map((v) => v.id)
    if (!due.length) return
    const preview = await runPublish(pub.publisherDeps({ now: 0, scheduled: 0 }), {
      config: pub.config(),
      ids: due,
      dryRun: true,
    })
    const ready = preview.items.filter((i) => i.decision.kind === 'now' || i.decision.kind === 'schedule')
    if (!ready.length) return
    this.lastAutopilot = Date.now()
    startPublish(pub, { ids: ready.map((i) => i.video.id), startedBy: 'scheduler' })
  }

  private insights(): void {
    const { pub } = this
    if (
      pub.settings.get('app.analyticsGranted') !== 'true' ||
      !pub.page() ||
      loginOnHold(pub, 'facebook') ||
      pub.jobs.isActive('insights-sync')
    )
      return
    // A sync that was cut short (offline, a rate limit) is tried again after an hour.
    const tried = Date.parse(pub.settings.get('app.insightsTriedAt') ?? '') || 0
    if (Date.now() - tried < INSIGHTS_RETRY_MS) return
    const last = Date.parse(pub.settings.get('app.lastInsightsSync') ?? '') || 0
    if (Date.now() - last >= INSIGHTS_EVERY_MS) startInsights(pub, 'scheduler')
  }

  /** Once a day: prune old live events, and back up the database. */
  private housekeeping(): void {
    const { pub } = this
    if (Date.now() - this.lastHousekeeping < 3_600_000) return
    this.lastHousekeeping = Date.now()
    pub.events.prune()
    pruneJobs(pub)
    pruneHistory(pub.db, pub.now())
    // Not while a post may be reading its copy.
    if (!pub.jobs.isActive('instagram-cycle')) pruneNormalized(pub.db, pub.paths.normalized, pub.now())
    const last = Date.parse(pub.settings.get('app.lastBackupAt') ?? '') || 0
    if (Date.now() - last >= DAY && !pub.jobs.isActive('backup')) startBackup(pub, 'scheduler')
  }
}

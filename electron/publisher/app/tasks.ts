import { copyFile, mkdir, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import Database from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { videos, type Video } from '../core/db/schema.js'
import { findPostById } from '../core/db/platform-post-repository.js'
import { runInstagramCycle, type CycleItem } from '../core/instagram/cycle.js'
import { findVideoByHash, findVideoById, insertVideo } from '../core/db/video-repository.js'
import { checkSpecFor, chooseTarget } from '../core/media/publish-target.js'
import { recheckVideos } from '../core/media/recheck-service.js'
import { hasSpecErrors } from '../core/media/reel-spec.js'
import { mtimeOf, sha256File } from '../core/scanner/file-identity.js'
import { findPendingReconcile, runPublish } from '../core/publisher/publish-service.js'
import { reconcileOne, stopsRun, type PublishOutcome } from '../core/publisher/publisher.js'
import { scanDirectory } from '../core/scanner/scan-service.js'
import { validateVideos } from '../core/validation/validate-service.js'
import { noteAccepted, noteRejected } from './access.js'
import { backupFileName, pruneBackups } from './backups.js'
import type { Actor, Publisher } from './context.js'
import { syncInsights } from './insights.js'
import { jobAbout } from './job-maintenance.js'
import { liveAnnouncer } from './notifications.js'
import type { JobContext, StartedBy } from './jobs.js'
import { sweepStorageIfDue } from './video-storage.js'

/** Sleeps, but wakes up when the job is cancelled. */
function abortableSleep(signal: AbortSignal) {
  return (ms: number) =>
    new Promise<void>((resolve) => {
      if (signal.aborted) return resolve()
      const onAbort = () => {
        clearTimeout(t)
        resolve()
      }
      const t = setTimeout(() => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      }, ms)
      signal.addEventListener('abort', onAbort, { once: true })
    })
}

const actorOf = (s: StartedBy): Actor =>
  s === 'scheduler' ? 'scheduler' : s === 'import' ? 'import' : s === 'export' ? 'export' : 'you'

// ---------------------------------------------------------------------------------------------- outcomes

/** What a Facebook result means for the window, the activity log, the project history and notifications. */
export function noteFacebookOutcome(
  pub: Publisher,
  video: Video,
  outcome: PublishOutcome,
  by: StartedBy,
): void {
  const v = pub.db.select().from(videos).where(eq(videos.id, video.id)).get() ?? video
  const name = `#${v.id} ${v.filename}`
  const actor = actorOf(by)
  // A check that found nothing new is no news: nothing in Activity, the history or the log.
  const changed = facebookChanged(video, v)
  if (!changed && ['scheduled', 'processing', 'uploading', 'unknown', 'held'].includes(outcome.result)) {
    if (!outcome.stop) noteAccepted(pub, 'facebook')
    else noteFacebookStop(pub, outcome, by)
    return
  }
  switch (outcome.result) {
    case 'published':
      pub.audit(actor, 'published', `${name} is live on Facebook`, { videoId: v.id, platform: 'facebook' })
      liveAnnouncer(pub).add(v.id, 'facebook')
      pub.history(
        v,
        'published-facebook',
        `${partName(v)} is live on Facebook${v.fbPermalink ? ` (${v.fbPermalink})` : ''}`,
      )
      break
    case 'scheduled':
      pub.audit(actor, 'scheduled', `${name} is scheduled on Facebook for ${pub.when(v.scheduledAt)}`, {
        videoId: v.id,
        platform: 'facebook',
      })
      pub.history(
        v,
        'publish-scheduled',
        `${partName(v)} scheduled on Facebook for ${pub.when(v.scheduledAt)}`,
      )
      break
    case 'draft':
      pub.audit(actor, 'draft', `${name} uploaded as a private draft`, {
        videoId: v.id,
        platform: 'facebook',
      })
      break
    case 'failed':
      pub.audit(actor, 'failed', `${name} failed on Facebook: ${outcome.message ?? ''}`, {
        videoId: v.id,
        platform: 'facebook',
      })
      pub.history(v, 'publish-failed', `${partName(v)} failed on Facebook: ${outcome.message ?? ''}`)
      pub.notify('Facebook upload failed', `${v.filename}: ${outcome.message ?? ''}`, 'error', {
        videoId: v.id,
      })
      break
    case 'lost':
      // Told once for all of them (see tellLost).
      pub.audit(actor, 'failed', `${name}: ${outcome.message ?? ''}`, {
        videoId: v.id,
        platform: 'facebook',
      })
      pub.history(v, 'publish-failed', `${partName(v)} is no longer on Facebook`)
      break
    case 'held':
      pub.audit(actor, 'held', `${name} held: ${outcome.message ?? ''}`, {
        videoId: v.id,
        platform: 'facebook',
      })
      break
    case 'processing':
    case 'uploading':
    case 'unknown':
      pub.audit(actor, outcome.result, `${name}: ${outcome.message ?? outcome.result}`, {
        videoId: v.id,
        platform: 'facebook',
      })
      break
    default:
      break
  }
  if (outcome.stop) noteFacebookStop(pub, outcome, by)
  else if (['published', 'scheduled', 'draft'].includes(outcome.result)) noteAccepted(pub, 'facebook')
  pub.videosChanged([v.id])
}

const facebookChanged = (a: Video, b: Video) =>
  a.state !== b.state ||
  a.scheduledAt !== b.scheduledAt ||
  a.lastError !== b.lastError ||
  a.fbVideoId !== b.fbVideoId

function noteFacebookStop(pub: Publisher, outcome: PublishOutcome, by: StartedBy): void {
  if (outcome.stop === 'pause')
    pub.notify(
      'Facebook publishing paused',
      outcome.message ?? 'Facebook blocked an upload (368).',
      'error',
      {
        screen: 'home',
      },
    )
  if (outcome.stop === 'fatal') {
    const message = outcome.message ?? 'The token was rejected.'
    // Once per refused login in the background; something you started always answers.
    if (noteRejected(pub, 'facebook', message) || by === 'you')
      pub.notify('Facebook connection problem', message, 'error', { screen: 'facebook' })
  }
}

/** One message for all the posts a run found gone. */
function tellLost(pub: Publisher, platform: 'facebook' | 'instagram', ids: number[]): void {
  if (!ids.length) return
  const where = platform === 'facebook' ? 'Facebook' : 'Instagram'
  pub.notify(
    ids.length === 1 ? `A post is no longer on ${where}` : `${ids.length} posts are no longer on ${where}`,
    platform === 'facebook'
      ? 'They may have been deleted there. Nothing is sent again by itself: say on Home what to do with them.'
      : 'Reel Studio can’t tell whether they were posted. Nothing is sent again by itself: say on Home what to do with them.',
    'warn',
    ids.length === 1 ? { videoId: ids[0]! } : { screen: 'home' },
  )
}

export function noteInstagramOutcome(pub: Publisher, it: CycleItem, by: StartedBy): void {
  const o = it.outcome
  if (!o) return
  const post = findPostById(pub.db, it.post.id)
  const v = it.video
  const name = `#${it.post.videoId} ${v?.filename ?? ''}`
  const actor = actorOf(by)
  const changed = post?.state !== it.post.state || post.lastError !== it.post.lastError
  if (o.stop === 'fatal') {
    const message = o.message ?? 'The login was rejected.'
    if (noteRejected(pub, 'instagram', message) || by === 'you')
      pub.notify('Instagram connection problem', message, 'error', { screen: 'instagram' })
  } else if (!o.stop && ['published', 'prepared', 'processing'].includes(o.result))
    noteAccepted(pub, 'instagram')
  if (o.result === 'published') {
    pub.audit(actor, 'published', `${name} is live on Instagram`, {
      videoId: it.post.videoId,
      platform: 'instagram',
    })
    liveAnnouncer(pub).add(it.post.videoId, 'instagram')
    if (v)
      pub.history(
        v,
        'published-instagram',
        `${partName(v)} is live on Instagram${post?.permalink ? ` (${post.permalink})` : ''}`,
      )
  } else if (o.result === 'failed') {
    pub.audit(actor, 'failed', `${name} failed on Instagram: ${o.message ?? ''}`, {
      videoId: it.post.videoId,
      platform: 'instagram',
    })
    if (v) pub.history(v, 'publish-failed', `${partName(v)} failed on Instagram: ${o.message ?? ''}`)
    pub.notify('Instagram post failed', `${v?.filename ?? name}: ${o.message ?? ''}`, 'error', {
      videoId: it.post.videoId,
    })
  } else if (o.result === 'lost') {
    // Told once for all of them (see tellLost).
    pub.audit(actor, 'failed', `${name}: ${o.message ?? ''}`, {
      videoId: it.post.videoId,
      platform: 'instagram',
    })
  } else if (o.result !== 'skipped' && changed) {
    pub.audit(actor, o.result, `${name} (${it.action}): ${o.message ?? o.result}`, {
      videoId: it.post.videoId,
      platform: 'instagram',
    })
  }
  if (o.stop === 'pause')
    pub.notify('Instagram publishing paused', o.message ?? 'Instagram blocked a post.', 'error', {
      screen: 'instagram',
    })
  pub.videosChanged([it.post.videoId])
}

/** "Publish to Facebook: Kismat · Ep 3–7" when the job is about chosen videos. */
function titled(pub: Publisher, base: string, ids: number[] | undefined): string {
  const about = ids?.length ? jobAbout(pub, { ids }) : null
  return about ? `${base}: ${about}` : base
}

function partName(v: Video): string {
  return v.sourcePart && v.sourceTotal ? `Part ${v.sourcePart}/${v.sourceTotal}` : v.filename
}

// ---------------------------------------------------------------------------------------------- jobs

export function startPublish(
  pub: Publisher,
  o: { ids?: number[]; draft?: boolean; concurrency?: number; startedBy: StartedBy; idempotencyKey?: string },
): string {
  return pub.jobs.start(
    {
      kind: 'publish',
      title: titled(pub, o.draft ? 'Upload drafts to Facebook' : 'Publish to Facebook', o.ids),
      startedBy: o.startedBy,
      params: { ids: o.ids, draft: o.draft },
      idempotencyKey: o.idempotencyKey,
    },
    async (ctx) => {
      const config = pub.config()
      const deps = {
        ...pub.publisherDeps({ now: pub.opts.timing?.postNowWaitS ?? 120, scheduled: 0 }),
        sleep: abortableSleep(ctx.signal),
      }
      const runOpts = {
        config,
        ids: o.ids,
        draft: o.draft,
        concurrency: o.concurrency ?? config.publishing.concurrency,
        signal: ctx.signal,
      }
      const preview = await runPublish(deps, { ...runOpts, dryRun: true })
      const total = preview.items.filter((i) => ['now', 'schedule', 'draft'].includes(i.decision.kind)).length
      let done = 0
      ctx.progress({
        done,
        total,
        phase: preview.pendingReconcile.length ? 'Checking with Facebook' : 'Uploading',
      })
      const report = await runPublish(deps, runOpts, (e) => {
        if (e.type === 'reconciled') {
          ctx.log('info', `Checked #${e.video.id} ${e.video.filename}: ${e.outcome.result}`, e.video.id)
          noteFacebookOutcome(pub, e.video, e.outcome, o.startedBy)
        }
        if (e.type === 'waiting')
          ctx.log('info', `Waiting ${e.seconds}s before the next upload (gap between uploads)`)
        if (e.type === 'start') {
          ctx.progress({ done, total, current: e.video.filename, phase: 'Uploading' })
          ctx.log('info', `Uploading #${e.video.id} ${e.video.filename}`, e.video.id)
          pub.videosChanged([e.video.id])
        }
        if (e.type === 'done') {
          done += 1
          ctx.progress({ done, total, current: e.video.filename, phase: 'Uploading' })
          const level = e.outcome.result === 'failed' || e.outcome.result === 'unknown' ? 'error' : 'info'
          ctx.log(
            level,
            `#${e.video.id} ${e.video.filename}: ${e.outcome.result}${e.outcome.message ? ` (${e.outcome.message})` : ''}`,
            e.video.id,
          )
          noteFacebookOutcome(pub, e.video, e.outcome, o.startedBy)
        }
      })
      // Held videos (limits, window) changed state too.
      pub.videosChanged(report.items.map((i) => i.video.id))
      const outcomes = [...report.reconciled, ...report.items.flatMap((i) => (i.outcome ? [i.outcome] : []))]
      tellLost(
        pub,
        'facebook',
        outcomes.filter((x) => x.result === 'lost').map((x) => x.videoId),
      )
      const count = (r: PublishOutcome['result']) => outcomes.filter((x) => x.result === r).length
      const summary = {
        published: count('published'),
        scheduled: count('scheduled'),
        drafts: count('draft'),
        processing: count('processing'),
        failed: count('failed'),
        unknown: count('unknown'),
        held: report.items.filter((i) => i.decision.kind === 'hold').length,
        stopped: report.stopped ?? null,
        rateLimited: report.rateLimited,
      }
      if (report.stopped) throw new Error(report.stopped.message || `Stopped (${report.stopped.reason})`)
      if (o.startedBy !== 'scheduler' && total)
        pub.notify(
          'Publishing finished',
          `${summary.published} published, ${summary.scheduled} scheduled${summary.failed ? `, ${summary.failed} failed` : ''}`,
          summary.failed ? 'warn' : 'info',
        )
      return summary
    },
  )
}

export function startReconcile(pub: Publisher, startedBy: StartedBy, ids?: number[]): string {
  return pub.jobs.start(
    { kind: 'reconcile', title: titled(pub, 'Check with Facebook', ids), startedBy, params: { ids } },
    async (ctx) => {
      const deps = pub.publisherDeps({ now: 0, scheduled: 0 })
      const pending = findPendingReconcile(pub.db, pub.now(), { ids })
      let done = 0
      const results: Record<string, number> = {}
      const lost: number[] = []
      try {
        for (const v of pending) {
          if (ctx.signal.aborted) break
          ctx.progress({ done, total: pending.length, current: v.filename })
          const outcome = await reconcileOne(deps, v.id)
          results[outcome.result] = (results[outcome.result] ?? 0) + 1
          // In the background only what changed is worth a line.
          const after = findVideoById(pub.db, v.id)
          if (startedBy === 'you' || (after && facebookChanged(v, after)))
            ctx.log(
              'info',
              `#${v.id} ${v.filename} (${v.state}): ${outcome.result}${outcome.message ? ` (${outcome.message})` : ''}`,
              v.id,
            )
          noteFacebookOutcome(pub, v, outcome, startedBy)
          if (outcome.result === 'lost') lost.push(v.id)
          done += 1
          if (stopsRun(outcome.stop)) throw new Error(outcome.message ?? outcome.stop)
        }
      } finally {
        // Also after a failure: the next check waits its turn instead of starting over at once.
        pub.settings.set('app.lastReconcileAt', pub.now().toISOString())
        tellLost(pub, 'facebook', lost)
      }
      ctx.progress({ done, total: pending.length })
      return { checked: done, results }
    },
  )
}

export function startInstagramCycle(pub: Publisher, o: { ids?: number[]; startedBy: StartedBy }): string {
  return pub.jobs.start(
    {
      kind: 'instagram-cycle',
      title: titled(pub, 'Instagram: prepare and post', o.ids),
      startedBy: o.startedBy,
      params: { ids: o.ids },
    },
    async (ctx) => {
      const deps = { ...pub.instagramDeps(), sleep: abortableSleep(ctx.signal) }
      const config = pub.config()
      const preview = await runInstagramCycle(deps, { config, ids: o.ids, dryRun: true })
      const total = preview.items.filter((i) => i.action !== 'wait').length
      let done = 0
      ctx.progress({ done, total })
      const report = await runInstagramCycle(deps, { config, ids: o.ids, signal: ctx.signal }, (it) => {
        done += 1
        // A post that fell due meanwhile counts too.
        ctx.progress({ done, total: Math.max(total, done), current: it.video?.filename, phase: it.action })
        const o2 = it.outcome
        ctx.log(
          o2?.result === 'failed' || o2?.result === 'unknown' ? 'error' : 'info',
          `${it.action} #${it.post.videoId} ${it.video?.filename ?? ''}: ${o2?.result ?? ''}${o2?.message ? ` (${o2.message})` : ''}`,
          it.post.videoId,
        )
        noteInstagramOutcome(pub, it, o.startedBy)
      })
      // Leftover copies in the video storage (a cancelled post, a delete that failed): at most hourly.
      await sweepStorageIfDue(pub)
      tellLost(
        pub,
        'instagram',
        report.items.flatMap((i) => (i.outcome?.result === 'lost' ? [i.post.videoId] : [])),
      )
      if (report.paused && total) ctx.log('warn', `Instagram is paused: ${report.paused}`)
      if (report.stopped) throw new Error(report.stopped.message || report.stopped.reason)
      const by = (r: string) => report.items.filter((i) => i.outcome?.result === r).length
      return {
        published: by('published'),
        prepared: by('prepared'),
        failed: by('failed'),
        waiting: report.items.length - done,
      }
    },
  )
}

export function startScan(pub: Publisher, dir: string, startedBy: StartedBy = 'you'): string {
  return pub.jobs.start(
    { kind: 'scan', title: `Scan ${basename(dir)}`, startedBy, params: { dir } },
    async (ctx) => {
      const summary = await scanDirectory({
        db: pub.db,
        dir,
        probe: pub.probe,
        hash: pub.opts.hash,
        rules: { reelMaxDurationS: pub.config().publishing.reelMaxDurationS },
        logger: pub.logger,
        onProgress: (i, total, file) => {
          if (ctx.signal.aborted) throw new Error('Cancelled')
          ctx.progress({ done: i - 1, total, current: basename(file) })
        },
      })
      for (const e of summary.errors) ctx.log('warn', `${basename(e.path)}: ${e.message}`)
      const ids = summary.newVideos.flatMap((v) => (v.id ? [v.id] : []))
      if (ids.length) pub.audit('you', 'added', `Added ${ids.length} video(s) from ${dir}`)
      pub.videosChanged(ids)
      return {
        found: summary.found,
        added: ids.length,
        duplicates: summary.duplicates.length,
        moved: summary.moved.length,
        missing: summary.missing.length,
        errors: summary.errors.length,
      }
    },
  )
}

/** Adds chosen files: referenced where they are, or copied into <workspace>/library/ first. */
export function startAddVideos(pub: Publisher, paths: string[], copy: boolean): string {
  return pub.jobs.start(
    {
      kind: 'add-videos',
      title: `Add ${paths.length} video(s)`,
      startedBy: 'you',
      params: { count: paths.length, copy },
    },
    async (ctx) => {
      const library = join(pub.opts.workspaceRoot, 'library')
      if (copy) await mkdir(library, { recursive: true })
      const added: number[] = []
      let duplicates = 0
      let failed = 0
      let done = 0
      for (const src of paths) {
        if (ctx.signal.aborted) break
        ctx.progress({ done, total: paths.length, current: basename(src) })
        try {
          // Known content is reported, not copied: a duplicate never leaves a stray copy behind.
          const fileHash = await (pub.opts.hash ?? sha256File)(src)
          const known = findVideoByHash(pub.db, fileHash)
          if (known) {
            duplicates += 1
            ctx.log('info', `${basename(src)}: already in the library as #${known.id} (${known.filename})`)
          } else {
            let target = src
            if (copy) {
              target = await uniquePath(library, basename(src))
              await copyFile(src, target)
            }
            added.push(...(await scanFile(pub, target, fileHash)))
          }
        } catch (err) {
          failed += 1
          ctx.log('warn', `${basename(src)}: ${(err as Error).message}`)
        }
        done += 1
      }
      ctx.progress({ done, total: paths.length })
      if (added.length)
        pub.audit(
          'you',
          'added',
          `Added ${added.length} video(s)${copy ? ' (copied into the workspace)' : ''}`,
        )
      pub.videosChanged(added)
      return { added: added.length, duplicates, failed }
    },
  )
}

/** Registers one file the way the scanner does (hash, probe, spec), without scanning its folder. */
async function scanFile(pub: Publisher, file: string, knownHash?: string): Promise<number[]> {
  const st = await stat(file)
  const fileHash = knownHash ?? (await (pub.opts.hash ?? sha256File)(file))
  if (findVideoByHash(pub.db, fileHash)) throw new Error('already in the library')
  const rules = { reelMaxDurationS: pub.config().publishing.reelMaxDurationS }
  const info = await pub.probe(file)
  const target = chooseTarget(info.durationS, rules)
  const issues = checkSpecFor(target, info, st.size, rules)
  const row = insertVideo(pub.db, {
    fileHash,
    filePath: file,
    filename: basename(file),
    fileSize: st.size,
    fileMtime: mtimeOf(st),
    durationS: info.durationS,
    width: info.video?.width ?? null,
    height: info.video?.height ?? null,
    fps: info.video?.avgFps ?? info.video?.fps ?? null,
    videoCodec: info.video?.codec ?? null,
    audioCodec: info.audio?.codec ?? null,
    audioSampleRate: info.audio?.sampleRate ?? null,
    audioChannels: info.audio?.channels ?? null,
    container: info.container,
    bitrate: info.bitrate,
    mediaInfo: info,
    publishTarget: target,
    specOk: !hasSpecErrors(issues),
    specIssues: issues,
  })
  return [row.id]
}

async function uniquePath(dir: string, name: string): Promise<string> {
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let i = 1; ; i++) {
    const candidate = join(dir, i === 1 ? name : `${stem} (${i})${ext}`)
    try {
      await stat(candidate)
    } catch {
      return candidate
    }
  }
}

export function startRecheck(pub: Publisher, ids?: number[]): string {
  return pub.jobs.start(
    { kind: 'recheck', title: titled(pub, 'Recheck specs', ids), startedBy: 'you', params: { ids } },
    () => {
      const summary = recheckVideos(pub.db, { reelMaxDurationS: pub.config().publishing.reelMaxDurationS })
      pub.videosChanged(ids ?? [])
      return Promise.resolve(summary)
    },
  )
}

export function startValidate(pub: Publisher, ids?: number[]): string {
  return pub.jobs.start(
    { kind: 'validate', title: titled(pub, 'Validate videos', ids), startedBy: 'you', params: { ids } },
    async (ctx) => {
      const report = await validateVideos(pub.db, {
        config: pub.config(),
        now: pub.now(),
        ids,
        facebookConnected: Boolean(pub.page()),
      })
      for (const v of report.videos)
        for (const e of v.errors) ctx.log('error', `#${v.id} ${v.filename}: ${e}`, v.id)
      return {
        checked: report.videos.length,
        valid: report.valid,
        invalid: report.invalid,
        problems: report.global.errors,
      }
    },
  )
}

export function startInsights(pub: Publisher, startedBy: StartedBy): string {
  // Pressed by you: every post is tried again, also those that failed before.
  return pub.jobs.start({ kind: 'insights-sync', title: 'Sync insights', startedBy }, (ctx) =>
    syncInsights(pub, ctx, { retryFailed: startedBy === 'you' }),
  )
}

/** A copy of the database with SQLite's backup API (rotation: `pruneBackups`). */
export function startBackup(pub: Publisher, startedBy: StartedBy, label = 'nightly'): string {
  return pub.jobs.start({ kind: 'backup', title: 'Back up publishing data', startedBy }, async () => {
    const file = await backupNow(pub, label)
    return { file }
  })
}

export async function backupNow(pub: Publisher, label: string): Promise<string> {
  await mkdir(pub.paths.backups, { recursive: true })
  const file = join(pub.paths.backups, backupFileName(pub.now(), label))
  await pub.handle.sqlite.backup(file)
  // A plain single file (no WAL), so it can be read, copied and restored on its own.
  const copy = new Database(file)
  try {
    copy.pragma('journal_mode = DELETE')
  } finally {
    copy.close()
  }
  pub.settings.set('app.lastBackupAt', pub.now().toISOString())
  pruneBackups(pub.paths.backups)
  return file
}

export type { JobContext }

import { readFile, stat } from 'node:fs/promises'
import { setAppState } from '../db/app-state.js'
import type { Db } from '../db/client.js'
import { findPostById, listPosts, updatePost } from '../db/platform-post-repository.js'
import type { PlatformPost, Video } from '../db/schema.js'
import { findVideoById } from '../db/video-repository.js'
import {
  isLostPost,
  LOST_AFTER_MS,
  LOST_POST_CODE,
  OFFLINE_CODE,
  OFFLINE_RETRY_MS,
  type AttemptStep,
} from '../domain/states.js'
import { buildDescription } from '../content/description.js'
import { describeError, isGone, isNoAccess, isOffline, wasAnswered } from '../facebook/errors.js'
import type { GraphClient } from '../facebook/graph-client.js'
import { INSTAGRAM_REEL_SPEC, instagramBlockers } from '../media/instagram-spec.js'
import { normalizeForInstagram, type NormalizeResult } from '../media/normalize.js'
import { finishAttempt, startAttempt } from '../publisher/attempts.js'
import type { Logger } from '../utils/logger.js'
import { toIso } from '../utils/time.js'
import {
  classifyInstagramError,
  igContainerStatus,
  igCreateReelsContainer,
  igMediaPermalink,
  igPublish,
  igRecentMedia,
  igUpload,
  type ContainerStatus,
  type IgMediaSummary,
} from './ig-api.js'
import { claimPost, releasePost } from './lease.js'

export interface InstagramDeps {
  db: Db
  client: GraphClient
  igUserId: string
  token: string
  owner: string
  now: () => Date
  sleep: (ms: number) => Promise<void>
  logger?: Logger
  maxRetries: number
  backoffMs?: number[]
  /** Where re-encoded files go (workspace/data/normalized). */
  normalizedDir: string
  normalize?: (video: Video, outDir: string) => Promise<NormalizeResult>
  /** How long one prepare waits for Instagram to finish processing before leaving it for the next cycle. */
  processingWaitMs: number
  pollIntervalMs: number
  /**
   * The person's own storage (S3/R2 or Azure): the file is put there and Instagram is given a link; the
   * copy is removed once Instagram has it. Direct login (Instagram API with Instagram Login) only takes
   * Reels by URL, so every video goes this way. Page-linked login uploads the bytes straight to
   * Instagram, which fails above 90 s, so only longer videos go by link (`onlyAboveS`).
   * Unset: no storage, bytes only, 90 s at most.
   */
  hosting?: {
    upload: (filePath: string, name: string) => Promise<{ key: string; url: string }>
    remove: (key: string) => Promise<void>
    keyFor: (name: string) => string
    /** Only videos longer than this go by link; shorter ones are uploaded straight to Instagram. */
    onlyAboveS?: number
  }
}

/** The longest Reel these deps can post: 15 min by link, 90 s as bytes. */
export function instagramMaxDurationS(deps: Pick<InstagramDeps, 'hosting'>): number {
  return deps.hosting ? INSTAGRAM_REEL_SPEC.maxLinkDurationS : INSTAGRAM_REEL_SPEC.maxDurationS
}

/** Whether this video goes to Instagram by link (through storage) rather than as uploaded bytes. */
export function goesByLink(deps: Pick<InstagramDeps, 'hosting'>, video: Pick<Video, 'mediaInfo'>): boolean {
  if (!deps.hosting) return false
  const above = deps.hosting.onlyAboveS
  return above === undefined || (video.mediaInfo?.durationS ?? 0) > above + 0.5
}

/** The storage copy's name for a post: stable, so a later cycle can remove it. */
function hostedName(post: PlatformPost, video: Pick<Video, 'fileHash'>): string {
  return `reel-studio-ig-${post.id}-${video.fileHash.slice(0, 16)}.mp4`
}

/**
 * Removes the storage copy once Instagram no longer needs it (best effort; the storage sweep or a
 * lifecycle rule is the backstop).
 */
async function releaseHosted(deps: InstagramDeps, post: PlatformPost): Promise<void> {
  if (!deps.hosting) return
  const video = findVideoById(deps.db, post.videoId)
  if (!video || !goesByLink(deps, video)) return
  await deps.hosting
    .remove(deps.hosting.keyFor(hostedName(post, video)))
    .catch((err: unknown) =>
      deps.logger?.warn(
        { op: 'instagram-hosting', postId: post.id, err: String(err) },
        'could not remove the storage copy',
      ),
    )
}

export type InstagramResult =
  | 'prepared'
  | 'processing'
  | 'published'
  | 'held'
  | 'skipped'
  | 'failed'
  | 'unknown'
  | 'requeued'
  /** Instagram no longer has the upload and can't say whether it was posted: never sent again by itself. */
  | 'lost'

export interface InstagramOutcome {
  postId: number
  result: InstagramResult
  message?: string
  stop?: 'fatal' | 'pause' | 'rate_limit' | 'offline'
}

const PLATFORM = 'instagram'
const LOST_MESSAGE =
  'Instagram no longer has this upload, so Reel Studio can’t tell whether it was posted. Check your Instagram before sending it again.'
const DEFAULT_BACKOFF = [5_000, 15_000, 45_000]

class IgStepFailure extends Error {
  constructor(
    readonly cls: ReturnType<typeof classifyInstagramError>,
    readonly original: unknown,
    readonly step: AttemptStep,
  ) {
    super(describeError(original).message)
  }
}

/**
 * Prepare = make the video ready on Instagram without publishing it: re-encode if needed, create a
 * media container (its id is saved before any bytes are sent), upload, and wait for FINISHED.
 * Nothing is public until publishInstagramPost(), so an interrupted prepare is simply redone.
 */
export async function prepareInstagramPost(deps: InstagramDeps, postId: number): Promise<InstagramOutcome> {
  const { db } = deps
  if (!claimPost(db, postId, deps.owner, deps.now(), ['READY', 'HELD', 'UPLOADING'])) {
    return { postId, result: 'skipped', message: 'locked by another run or not ready' }
  }
  try {
    const post = mustPost(db, postId)
    if (isLostPost(post)) return keepLost(deps, post)
    const video = findVideoById(db, post.videoId)
    if (!video?.mediaInfo) return fail(deps, post, 'video or its metadata is missing; rescan the folder')
    if (!video.caption?.trim()) return skip(deps, post, 'caption is empty')
    const blockers = instagramBlockers(video.mediaInfo, video.fileSize, instagramMaxDurationS(deps))
    if (blockers.length) return fail(deps, post, `not possible on Instagram: ${blockers.join('; ')}`)

    // A container from an earlier attempt: reuse it if Instagram still has it, otherwise start over.
    if (post.containerId) {
      const { status, detail } = await containerStatus(deps, post, 'RECONCILE')
      if (publishMayHaveLanded(post) && (status === 'GONE' || status === 'UNKNOWN'))
        return leaveToReconcile(deps, post)
      if (status !== 'IN_PROGRESS') await releaseHosted(deps, post)
      if (status === 'FINISHED') return markUploaded(deps, post)
      if (status === 'PUBLISHED') return await reconcilePublished(deps, post)
      // Instagram refused the video itself: uploading the same file again would end the same way.
      if (status === 'ERROR') return fail(deps, post, processingError(detail))
      // Still working on it; without all its bytes (the upload was cut off) it never would be done.
      if (status === 'IN_PROGRESS' && post.uploadPath)
        return await waitForProcessing(deps, post.id, post.containerId)
      updatePost(db, post.id, { containerId: null, containerCreatedAt: null, uploadPath: null })
    }

    // Parts Reel Studio exported with its Meta profile already meet Instagram's specs: no re-encode.
    const normalized = video.instagramReady
      ? { path: video.filePath, transcoded: false, cached: false }
      : await (deps.normalize ?? defaultNormalize)(video, deps.normalizedDir)
    const size = (await stat(normalized.path)).size
    const caption = buildDescription(video.caption, video.hashtags)
    // By link: put the file where Instagram can fetch it (the person's own storage, a temporary link).
    let videoUrl: string | undefined
    if (deps.hosting && goesByLink(deps, video)) {
      const hosting = deps.hosting
      const stored = await step(
        deps,
        post,
        'TRANSFER',
        () => hosting.upload(normalized.path, hostedName(post, video)),
        `${size} bytes to your storage`,
      )
      videoUrl = stored.url
    }
    const { containerId } = await step(deps, post, 'START', () =>
      igCreateReelsContainer(deps.client, deps.igUserId, deps.token, {
        caption,
        videoUrl,
        thumbOffsetMs: video.coverOffsetMs,
      }),
    )
    updatePost(db, post.id, {
      containerId,
      containerCreatedAt: toIso(deps.now()),
      // By link there is nothing more to send; bytes count only once all of them arrived.
      uploadPath: videoUrl ? normalized.path : null,
      state: 'UPLOADING',
      lastError: null,
      lastErrorCode: null,
    })
    if (!videoUrl) {
      const data = await readFile(normalized.path)
      await step(
        deps,
        post,
        'TRANSFER',
        () => igUpload(deps.client, containerId, deps.token, data, 0, size),
        `${size} bytes`,
      )
      updatePost(db, post.id, { uploadPath: normalized.path })
    }
    const outcome = await waitForProcessing(deps, post.id, containerId)
    // Instagram has copied it (or given up): the storage copy is no longer needed.
    if (outcome.result !== 'processing') await releaseHosted(deps, mustPost(db, post.id))
    return outcome
  } catch (err) {
    return handleFailure(deps, postId, err)
  } finally {
    releasePost(db, postId, deps.owner)
  }
}

/**
 * Publish an UPLOADED post now. PUBLISHING + publish_sent_at are written before the call; if the
 * response is lost the post stays PUBLISHING and reconcileInstagramPost() decides, never a blind resend.
 */
export async function publishInstagramPost(deps: InstagramDeps, postId: number): Promise<InstagramOutcome> {
  const { db } = deps
  if (!claimPost(db, postId, deps.owner, deps.now(), ['UPLOADED'])) {
    return { postId, result: 'skipped', message: 'locked by another run or not uploaded yet' }
  }
  try {
    const post = mustPost(db, postId)
    const containerId = post.containerId as string
    const { status, detail } = await containerStatus(deps, post, 'VERIFY')
    if (publishMayHaveLanded(post) && (status === 'GONE' || status === 'UNKNOWN'))
      return leaveToReconcile(deps, post)
    if (status === 'ERROR') return fail(deps, post, processingError(detail))
    if (status === 'EXPIRED' || status === 'GONE') return requeue(deps, post)
    if (status === 'PUBLISHED') return await reconcilePublished(deps, post)

    for (let attempt = 0; ; attempt++) {
      updatePost(db, post.id, { state: 'PUBLISHING', publishSentAt: toIso(deps.now()) })
      const attemptId = startAttempt(db, post.videoId, 'FINISH', PLATFORM)
      try {
        const { mediaId } = await igPublish(deps.client, deps.igUserId, deps.token, containerId)
        finishAttempt(db, attemptId, 'ok')
        let permalink: string | undefined
        try {
          permalink = await igMediaPermalink(deps.client, mediaId, deps.token)
        } catch {
          // the post is live; the link can be fetched later
        }
        updatePost(db, post.id, {
          state: 'PUBLISHED',
          mediaId,
          permalink: permalink ?? null,
          publishedAt: toIso(deps.now()),
          lastError: null,
          lastErrorCode: null,
          retryCount: 0,
        })
        deps.logger?.info({ op: 'instagram-publish', postId, mediaId, permalink }, 'instagram post published')
        return { postId, result: 'published', message: permalink }
      } catch (err) {
        const cls = classifyInstagramError(err)
        finishAttempt(
          db,
          attemptId,
          cls === 'transient' || cls === 'not_ready'
            ? 'transient'
            : cls === 'permanent'
              ? 'permanent'
              : 'fatal',
          { error: err },
        )
        if (!wasAnswered(err)) {
          const msg = `publish outcome unknown (${describeError(err).message}); it will be checked, never re-sent blindly`
          updatePost(db, post.id, { lastError: msg, lastErrorCode: null })
          return { postId, result: 'unknown', message: msg }
        }
        // Instagram answered with an error: the post was definitely not published.
        updatePost(db, post.id, { state: 'UPLOADED' })
        if ((cls === 'transient' || cls === 'not_ready') && attempt < deps.maxRetries) {
          await deps.sleep(backoff(deps, attempt))
          continue
        }
        if (cls === 'not_ready')
          return { postId, result: 'processing', message: 'Instagram is still processing the video' }
        throw new IgStepFailure(cls, err, 'FINISH')
      }
    }
  } catch (err) {
    return handleFailure(deps, postId, err)
  } finally {
    releasePost(db, postId, deps.owner)
  }
}

/** Settles a PUBLISHING post whose publish response was lost. */
export async function reconcileInstagramPost(deps: InstagramDeps, postId: number): Promise<InstagramOutcome> {
  const { db } = deps
  if (!claimPost(db, postId, deps.owner, deps.now(), ['PUBLISHING', 'UPLOADING'])) {
    return { postId, result: 'skipped', message: 'locked by another run' }
  }
  try {
    const post = mustPost(db, postId)
    if (!post.containerId) {
      updatePost(db, post.id, { state: 'READY' })
      return { postId, result: 'requeued' }
    }
    const { status, detail } = await containerStatus(deps, post, 'RECONCILE')
    if (status === 'GONE')
      return publishMayHaveLanded(post) ? await reconcileMissing(deps, post) : requeue(deps, post)
    if (post.missingSince) updatePost(db, post.id, { missingSince: null })
    if (status === 'PUBLISHED') return await reconcilePublished(deps, post)
    if (status === 'FINISHED') {
      // Publish never landed (or prepare finished meanwhile): safe to publish again later.
      updatePost(db, post.id, { state: 'UPLOADED', lastError: null })
      return { postId, result: 'prepared' }
    }
    if (status === 'IN_PROGRESS') {
      checkAgainIn(deps, postId, CHECK_AGAIN_MS)
      return { postId, result: 'processing' }
    }
    if (status === 'UNKNOWN') {
      checkAgainIn(deps, postId, CHECK_AGAIN_MS)
      // An answer we can't read: never re-upload on a guess (it may be live). Checked again next cycle.
      noteOnce(deps, post, 'Instagram gave an unclear status; it is checked again', null)
      return { postId, result: 'unknown', message: 'unclear container status' }
    }
    if (status === 'ERROR') return fail(deps, post, processingError(detail))
    return requeue(deps, post)
  } catch (err) {
    // Reading the status failed: keep the state, try again next cycle.
    const original = err instanceof IgStepFailure ? err.original : err
    const { code, message } = describeError(original)
    checkAgainIn(deps, postId, CHECK_AGAIN_MS)
    noteOnce(deps, mustPost(db, postId), `could not check Instagram status: ${message}`, code)
    return {
      postId,
      result: 'unknown',
      message,
      stop:
        classifyInstagramError(original) === 'fatal' ? 'fatal' : isOffline(original) ? 'offline' : undefined,
    }
  } finally {
    releasePost(db, postId, deps.owner)
  }
}

// ---------- helpers ----------

/** The container's status; GONE when Instagram says it doesn't exist. */
async function containerStatus(
  deps: InstagramDeps,
  post: PlatformPost,
  name: AttemptStep,
): Promise<{ status: ContainerStatus | 'GONE'; detail: string | undefined }> {
  try {
    return await step(deps, post, name, () =>
      igContainerStatus(deps.client, post.containerId as string, deps.token),
    )
  } catch (err) {
    if (err instanceof IgStepFailure && isGone(err.original)) return { status: 'GONE', detail: undefined }
    throw err
  }
}

/** Publish was sent for this very container: it may be live, whatever the container says now. */
function publishMayHaveLanded(post: PlatformPost): boolean {
  return Boolean(
    post.publishSentAt && (!post.containerCreatedAt || post.publishSentAt >= post.containerCreatedAt),
  )
}

/** Never uploaded again on a guess: reconcile finds out whether it is live. */
function leaveToReconcile(deps: InstagramDeps, post: PlatformPost): InstagramOutcome {
  updatePost(deps.db, post.id, { state: 'PUBLISHING' })
  return { postId: post.id, result: 'unknown', message: 'checking whether Instagram already posted it' }
}

/** The prepared upload is no longer there and was never published: prepared again next cycle. */
function requeue(deps: InstagramDeps, post: PlatformPost): InstagramOutcome {
  const message = 'the prepared upload expired on Instagram; uploading it again'
  updatePost(deps.db, post.id, {
    state: 'READY',
    containerId: null,
    containerCreatedAt: null,
    uploadPath: null,
    missingSince: null,
    lastError: message,
    lastErrorCode: null,
  })
  return { postId: post.id, result: 'requeued', message }
}

const processingError = (detail: string | undefined) =>
  `Instagram could not process the video${detail ? `: ${detail}` : ''}`

/** A PUBLISHING post is checked again after this long, not every cycle. */
const CHECK_AGAIN_MS = 2 * 60_000
const CHECK_MISSING_MS = 10 * 60_000

function checkAgainIn(deps: InstagramDeps, postId: number, ms: number): void {
  updatePost(deps.db, postId, { nextAttemptAt: toIso(new Date(deps.now().getTime() + ms)) })
}

/** Notes a check's answer; the same answer again is nothing new. */
function noteOnce(deps: InstagramDeps, post: PlatformPost, lastError: string, code: string | null): void {
  if (post.lastError !== lastError) updatePost(deps.db, post.id, { lastError, lastErrorCode: code })
}

function keepLost(deps: InstagramDeps, post: PlatformPost): InstagramOutcome {
  updatePost(deps.db, post.id, { state: 'FAILED' })
  return { postId: post.id, result: 'skipped', message: LOST_MESSAGE }
}

/**
 * Publish was sent, no answer came, and now the container is gone. After an hour of the same answer the
 * post is looked for in the account's media; not found, it counts as lost (see LOST_POST_CODE).
 */
async function reconcileMissing(deps: InstagramDeps, post: PlatformPost): Promise<InstagramOutcome> {
  const now = deps.now()
  const checking = 'Instagram no longer has the upload; checking whether it was posted'
  const wait = (): InstagramOutcome => {
    checkAgainIn(deps, post.id, CHECK_MISSING_MS)
    noteOnce(deps, mustPost(deps.db, post.id), checking, null)
    return { postId: post.id, result: 'unknown', message: checking }
  }
  if (!post.missingSince) {
    updatePost(deps.db, post.id, { missingSince: toIso(now) })
    return wait()
  }
  if (now.getTime() - Date.parse(post.missingSince) < LOST_AFTER_MS) return wait()
  let found: IgMediaSummary[] = []
  try {
    found = await postedMedia(deps, post)
  } catch (err) {
    // Only an answer counts as "not there"; a passing problem is tried again.
    if (classifyInstagramError(err) !== 'permanent' && !isNoAccess(err)) throw err
  }
  if (found.length === 1) return markPublished(deps, post, found[0])
  updatePost(deps.db, post.id, { state: 'FAILED', lastError: LOST_MESSAGE, lastErrorCode: LOST_POST_CODE })
  return { postId: post.id, result: 'lost', message: LOST_MESSAGE }
}

/** The account's media that can be this post: its caption, since it was sent, not another post's. */
async function postedMedia(deps: InstagramDeps, post: PlatformPost): Promise<IgMediaSummary[]> {
  const video = findVideoById(deps.db, post.videoId)
  const caption = buildDescription(video?.caption, video?.hashtags).trim()
  const since = Date.parse(post.publishSentAt ?? post.containerCreatedAt ?? '1970-01-01') - 10 * 60_000
  const linked = new Set(
    listPosts(deps.db, PLATFORM).flatMap((p) => (p.id !== post.id && p.mediaId ? [p.mediaId] : [])),
  )
  return (await igRecentMedia(deps.client, deps.igUserId, deps.token, 50)).filter(
    (m) =>
      !linked.has(m.id) &&
      m.caption?.trim() === caption &&
      (!m.timestamp || Date.parse(m.timestamp.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) >= since),
  )
}

async function waitForProcessing(
  deps: InstagramDeps,
  postId: number,
  containerId: string,
): Promise<InstagramOutcome> {
  const deadline = deps.now().getTime() + deps.processingWaitMs
  for (;;) {
    const post = mustPost(deps.db, postId)
    const { status, detail } = await step(deps, post, 'VERIFY', () =>
      igContainerStatus(deps.client, containerId, deps.token),
    )
    if (status === 'FINISHED') return markUploaded(deps, post)
    if (status === 'ERROR') return fail(deps, post, processingError(detail))
    if (status === 'EXPIRED') return requeue(deps, post)
    if (deps.now().getTime() >= deadline) {
      return { postId, result: 'processing', message: 'uploaded; Instagram is still processing it' }
    }
    await deps.sleep(deps.pollIntervalMs)
  }
}

function markUploaded(deps: InstagramDeps, post: PlatformPost): InstagramOutcome {
  updatePost(deps.db, post.id, { state: 'UPLOADED', lastError: null, lastErrorCode: null, retryCount: 0 })
  return { postId: post.id, result: 'prepared' }
}

/** The container says PUBLISHED: find the media and record it. */
async function reconcilePublished(deps: InstagramDeps, post: PlatformPost): Promise<InstagramOutcome> {
  let match: IgMediaSummary | undefined
  try {
    match = (await postedMedia(deps, post))[0]
  } catch {
    // published for sure; ids are a nice-to-have
  }
  return markPublished(deps, post, match)
}

function markPublished(
  deps: InstagramDeps,
  post: PlatformPost,
  match: IgMediaSummary | undefined,
): InstagramOutcome {
  updatePost(deps.db, post.id, {
    state: 'PUBLISHED',
    mediaId: match?.id ?? null,
    permalink: match?.permalink ?? null,
    publishedAt: toIso(deps.now()),
    missingSince: null,
    lastError: null,
    lastErrorCode: null,
  })
  return { postId: post.id, result: 'published', message: match?.permalink }
}

async function step<T>(
  deps: InstagramDeps,
  post: PlatformPost,
  name: AttemptStep,
  call: () => Promise<T>,
  note?: string,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const attemptId = startAttempt(deps.db, post.videoId, name, PLATFORM)
    try {
      const value = await call()
      finishAttempt(deps.db, attemptId, 'ok', note ? { message: note } : undefined)
      return value
    } catch (err) {
      const cls = classifyInstagramError(err)
      finishAttempt(
        deps.db,
        attemptId,
        cls === 'transient' || cls === 'not_ready'
          ? 'transient'
          : cls === 'permanent'
            ? 'permanent'
            : 'fatal',
        { error: err },
      )
      if ((cls === 'transient' || cls === 'not_ready') && attempt < deps.maxRetries) {
        updatePost(deps.db, post.id, { retryCount: attempt + 1 })
        await deps.sleep(backoff(deps, attempt))
        continue
      }
      throw new IgStepFailure(cls, err, name)
    }
  }
}

function handleFailure(deps: InstagramDeps, postId: number, err: unknown): InstagramOutcome {
  const failure =
    err instanceof IgStepFailure ? err : new IgStepFailure(classifyInstagramError(err), err, 'START')
  const { code, message } = describeError(failure.original)
  const where = `${failure.step}: ${message}`
  const post = findPostById(deps.db, postId)
  if (isOffline(failure.original)) {
    // Nobody answered: the post waits as it is and is tried again. (A publish call without an answer
    // never ends up here: it stays PUBLISHING and is reconciled.)
    updatePost(deps.db, postId, {
      nextAttemptAt: toIso(new Date(deps.now().getTime() + OFFLINE_RETRY_MS)),
      lastError: `${where}; tried again by itself`,
      lastErrorCode: OFFLINE_CODE,
    })
    return { postId, result: 'skipped', message: where, stop: 'offline' }
  }
  switch (failure.cls) {
    case 'fatal':
      updatePost(deps.db, postId, { lastError: where, lastErrorCode: code })
      return { postId, result: 'skipped', message: where, stop: 'fatal' }
    case 'pause':
      // Only Instagram is paused; Facebook publishing is unaffected.
      setAppState(deps.db, 'instagram_paused', 'true')
      setAppState(deps.db, 'instagram_paused_reason', `Instagram error ${code ?? '368'} at ${where}`)
      updatePost(deps.db, postId, { lastError: where, lastErrorCode: code })
      return { postId, result: 'skipped', message: where, stop: 'pause' }
    case 'rate_limit':
      updatePost(deps.db, postId, {
        state: post?.state === 'UPLOADED' || post?.state === 'PUBLISHING' ? 'UPLOADED' : 'HELD',
        nextAttemptAt: toIso(new Date(deps.now().getTime() + 60 * 60 * 1000)),
        lastError: where,
        lastErrorCode: code,
      })
      return { postId, result: 'held', message: where, stop: 'rate_limit' }
    default:
      updatePost(deps.db, postId, { state: 'FAILED', lastError: where, lastErrorCode: code })
      deps.logger?.error(
        { op: 'instagram-publish', postId, step: failure.step, code, error: message },
        'instagram post failed',
      )
      return { postId, result: 'failed', message: where }
  }
}

function fail(deps: InstagramDeps, post: PlatformPost, reason: string): InstagramOutcome {
  updatePost(deps.db, post.id, { state: 'FAILED', lastError: reason, lastErrorCode: 'PRECHECK' })
  return { postId: post.id, result: 'failed', message: reason }
}

function skip(deps: InstagramDeps, post: PlatformPost, reason: string): InstagramOutcome {
  updatePost(deps.db, post.id, { lastError: reason, lastErrorCode: 'PRECHECK' })
  return { postId: post.id, result: 'skipped', message: reason }
}

function mustPost(db: Db, id: number): PlatformPost {
  const p = findPostById(db, id)
  if (!p) throw new Error(`instagram post ${id} not found`)
  return p
}

function backoff(deps: InstagramDeps, attempt: number): number {
  const list = deps.backoffMs ?? DEFAULT_BACKOFF
  return list[Math.min(attempt, list.length - 1)] ?? 0
}

const defaultNormalize = (video: Video, outDir: string): Promise<NormalizeResult> => {
  if (!video.mediaInfo) throw new Error('video has no metadata')
  return normalizeForInstagram(
    {
      fileHash: video.fileHash,
      filePath: video.filePath,
      fileSize: video.fileSize,
      mediaInfo: video.mediaInfo,
    },
    outDir,
  )
}

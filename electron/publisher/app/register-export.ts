import { stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { and, eq } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { AfterExport, MainRequests } from '@shared/publishing'
import { findPost, insertPost, updatePost } from '../core/db/platform-post-repository.js'
import { videos, type Video } from '../core/db/schema.js'
import { findVideoByHash, insertVideo, updateVideo } from '../core/db/video-repository.js'
import { instagramBlockers, needsInstagramTranscode } from '../core/media/instagram-spec.js'
import { checkSpecFor, chooseTarget } from '../core/media/publish-target.js'
import { hasSpecErrors } from '../core/media/reel-spec.js'
import { mtimeOf, sha256File } from '../core/scanner/file-identity.js'
import { applySchedulePlan, buildSchedulePlan } from '../core/scheduling/schedule-service.js'
import { toIso } from '../core/utils/time.js'
import type { Publisher } from './context.js'
import { instagramMaxSeconds } from './instagram-direct.js'
import { freeInstagramSlots, normaliseTags, scheduleOptions } from './operations.js'

export type RegisterRequest = MainRequests['registerExportPart']

export interface RegisterResult {
  videoId: number
  /** False when this part was registered before (a retry or resume never registers twice). */
  created: boolean
  facebookAt: string | null
  instagramAt: string | null
  /** Why Instagram was left out, if it was asked for. */
  instagramSkipped: string | null
}

/** Fills a caption template: {part} (or {n}), {total}, {name}, {label}. */
export function fillTemplate(template: string, r: Pick<RegisterRequest, 'projectName' | 'part'>): string {
  return template
    .replaceAll('{part}', String(r.part.index))
    // {n} as in bulk captions: for an export, the part's own number.
    .replaceAll('{n}', String(r.part.index))
    .replaceAll('{total}', String(r.part.total))
    .replaceAll('{name}', r.projectName)
    .replaceAll('{label}', r.part.label)
    .trim()
}

/**
 * A finished export part joins the publishing library, linked to its project, run and part. The export
 * profile matches Meta's specs, so it's marked Instagram-ready (no re-encode). Keyed by run and part:
 * an export retry or resume never registers or changes a part twice.
 */
export function registerExportPart(pub: Publisher, r: RegisterRequest): Promise<RegisterResult> {
  // One at a time: the export hook and History → Publish can register the same part at once, and the
  // check below must see the other's insert (it awaits hashing and probing in between).
  const next = registering.then(() => registerOne(pub, r))
  registering = next.catch(() => undefined)
  return next
}

let registering: Promise<unknown> = Promise.resolve()

async function registerOne(pub: Publisher, r: RegisterRequest): Promise<RegisterResult> {
  const existing = pub.db
    .select()
    .from(videos)
    .where(
      and(
        eq(videos.sourceProject, r.projectRel),
        eq(videos.sourceRun, r.runId),
        eq(videos.sourcePart, r.part.index),
      ),
    )
    .get()
  if (existing)
    return {
      videoId: existing.id,
      created: false,
      facebookAt: null,
      instagramAt: null,
      instagramSkipped: null,
    }

  const file = join(r.runDir, r.part.fileName)
  const st = await stat(file)
  const fileHash = await (pub.opts.hash ?? sha256File)(file)
  const source = {
    sourceProject: r.projectRel,
    sourceRun: r.runId,
    sourcePart: r.part.index,
    sourceTotal: r.part.total,
    sourceLabel: r.part.label || null,
  }

  const dup = findVideoByHash(pub.db, fileHash)
  if (dup) {
    // The same bytes are already known (e.g. added by hand before): link them, change nothing else.
    if (!dup.sourceProject) updateVideo(pub.db, dup.id, source)
    return { videoId: dup.id, created: false, facebookAt: null, instagramAt: null, instagramSkipped: null }
  }

  const rules = { reelMaxDurationS: pub.config().publishing.reelMaxDurationS }
  const info = await pub.probe(file)
  const target = chooseTarget(info.durationS, rules)
  const issues = checkSpecFor(target, info, st.size, rules)
  const after = r.afterExport?.enabled ? r.afterExport : null
  const video = insertVideo(pub.db, {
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
    caption: after ? fillTemplate(after.captionTemplate, r) || null : null,
    captionSource: after ? 'manual' : null,
    hashtags: after?.hashtags.length ? normaliseTags(after.hashtags) : null,
    ...source,
    // Ready for Instagram as it is only if it measures so (a fast split keeps the source's codecs; a
    // long part at high quality can pass 300 MB): otherwise it is re-encoded for Instagram first.
    instagramReady: !needsInstagramTranscode(info, st.size),
  })
  const result: RegisterResult = {
    videoId: video.id,
    created: true,
    facebookAt: null,
    instagramAt: null,
    instagramSkipped: null,
  }
  const what = `Part ${r.part.index}/${r.part.total}${r.part.label ? ` (${r.part.label})` : ''}`
  pub.audit('export', 'part-registered', `${what} of "${r.projectName}" joined the publishing queue`, {
    videoId: video.id,
  })
  if (after) applyAfterExport(pub, video, after, result)
  pub.history(video, 'publish-queued', `${what} queued for publishing`)
  if (result.facebookAt || result.instagramAt)
    pub.history(
      video,
      'publish-scheduled',
      `${what} scheduled${result.facebookAt ? ` on Facebook for ${pub.when(result.facebookAt)}` : ''}${
        result.instagramAt
          ? `${result.facebookAt ? ' and' : ''} on Instagram for ${pub.when(result.instagramAt)}`
          : ''
      }`,
    )
  pub.videosChanged([video.id])
  return result
}

/** "After export": schedule the new part on the platforms asked for. */
function applyAfterExport(pub: Publisher, video: Video, after: AfterExport, result: RegisterResult): void {
  const db = pub.db
  const from = after.schedule === 'from-date' && after.fromDate ? after.fromDate : undefined
  let fbAt: Date | null = null
  if (after.schedule !== 'draft' && (after.facebook || after.instagram)) {
    const plan = buildSchedulePlan(db, scheduleOptions(pub, { ids: [video.id], from }))
    const row = plan.rows[0]
    if (row) {
      fbAt = row.at
      if (after.facebook) {
        applySchedulePlan(db, plan)
        result.facebookAt = toIso(row.at)
      }
    }
  }
  if (!after.instagram || after.schedule === 'draft') return
  const blockers = video.mediaInfo
    ? instagramBlockers(video.mediaInfo, video.fileSize, instagramMaxSeconds(pub))
    : []
  if (blockers.length) {
    // Parts too long for Instagram (over 90 s without video storage) go to Facebook only.
    result.instagramSkipped = blockers.join('; ')
    return
  }
  const at =
    after.facebook && fbAt
      ? fbAt
      : (freeInstagramSlots(
          pub,
          1,
          // The date means midnight in the publishing timezone (as for Facebook), not UTC.
          from ? DateTime.fromISO(from, { zone: pub.config().publishing.timezone }).toJSDate() : undefined,
        )[0] ?? null)
  if (!at) return
  const values = {
    action: 'SCHEDULE' as const,
    scheduledAt: toIso(at),
    state: 'READY' as const,
    lastError: null,
  }
  const post = findPost(db, video.id, 'instagram')
  if (post) updatePost(db, post.id, values)
  else insertPost(db, { videoId: video.id, platform: 'instagram', ...values })
  result.instagramAt = toIso(at)
}

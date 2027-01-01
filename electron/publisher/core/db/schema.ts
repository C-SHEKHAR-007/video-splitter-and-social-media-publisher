import { sql } from 'drizzle-orm'
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import {
  ACTIONS,
  ATTEMPT_OUTCOMES,
  ATTEMPT_STEPS,
  CAPTION_SOURCES,
  PUBLISH_TARGETS,
  SUBMIT_KINDS,
  TARGET_SOURCES,
  VIDEO_STATES,
} from '../domain/states.js'
import type { MediaInfo, SpecIssue } from '../domain/media.js'
import { PLATFORMS, POST_KINDS, POST_STATES } from '../domain/platforms.js'

const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`

export const videos = sqliteTable(
  'videos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),

    // File identity
    fileHash: text('file_hash').notNull().unique(),
    filePath: text('file_path').notNull(),
    filename: text('filename').notNull(),
    fileSize: integer('file_size').notNull(),
    fileMtime: integer('file_mtime').notNull(),

    // Media metadata (ffprobe)
    durationS: real('duration_s'),
    width: integer('width'),
    height: integer('height'),
    fps: real('fps'),
    videoCodec: text('video_codec'),
    audioCodec: text('audio_codec'),
    audioSampleRate: integer('audio_sample_rate'),
    audioChannels: integer('audio_channels'),
    container: text('container'),
    bitrate: integer('bitrate'),
    specOk: integer('spec_ok', { mode: 'boolean' }),
    specIssues: text('spec_issues', { mode: 'json' }).$type<SpecIssue[]>(),
    mediaInfo: text('media_info', { mode: 'json' }).$type<MediaInfo>(),
    normalizedPath: text('normalized_path'),

    // Content
    transcript: text('transcript'),
    transcriptLang: text('transcript_lang'),
    caption: text('caption'),
    hashtags: text('hashtags', { mode: 'json' }).$type<string[]>(),
    title: text('title'),
    captionSource: text('caption_source', { enum: CAPTION_SOURCES }),
    aiModel: text('ai_model'),
    generatedAt: text('generated_at'),
    isAiGenerated: integer('is_ai_generated', { mode: 'boolean' }).notNull().default(false),

    // Intent + lifecycle
    publishTarget: text('publish_target', { enum: PUBLISH_TARGETS }).notNull().default('REEL'),
    targetSource: text('target_source', { enum: TARGET_SOURCES }).notNull().default('auto'),
    action: text('action', { enum: ACTIONS }),
    scheduledAt: text('scheduled_at'), // ISO-8601 UTC
    state: text('state', { enum: VIDEO_STATES }).notNull().default('NEW'),

    // Facebook
    fbVideoId: text('fb_video_id').unique(),
    fbPostId: text('fb_post_id'),
    fbPermalink: text('fb_permalink'),
    bytesUploaded: integer('bytes_uploaded').notNull().default(0),
    finishSentAt: text('finish_sent_at'),
    /** How it was handed to Facebook: a private draft is never taken for a scheduled post later. */
    submittedAs: text('submitted_as', { enum: SUBMIT_KINDS }),
    /** Since when Facebook answers that the post doesn't exist (null: it was there at the last check). */
    missingSince: text('missing_since'),
    publishedAt: text('published_at'),

    // Retry / errors
    retryCount: integer('retry_count').notNull().default(0),
    nextAttemptAt: text('next_attempt_at'),
    lastErrorCode: text('last_error_code'),
    lastError: text('last_error'),

    // Where Reel Studio made it (project folder relative to the workspace root, export run, part)
    sourceProject: text('source_project'),
    sourceRun: text('source_run'),
    sourcePart: integer('source_part'),
    sourceTotal: integer('source_total'),
    sourceLabel: text('source_label'),
    /** Exported with Meta's specs already (H.264, AAC 48 kHz): no re-encode needed for Instagram. */
    instagramReady: integer('instagram_ready', { mode: 'boolean' }).notNull().default(false),
    /** The cover frame Instagram shows, ms from the start (null: Instagram picks one). */
    coverOffsetMs: integer('cover_offset_ms'),

    // Lease lock
    lockedBy: text('locked_by'),
    lockExpiresAt: text('lock_expires_at'),

    version: integer('version').notNull().default(1),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    index('videos_state_idx').on(t.state),
    index('videos_scheduled_at_idx').on(t.scheduledAt),
    index('videos_finish_sent_at_idx').on(t.finishSentAt),
    index('videos_file_path_idx').on(t.filePath),
  ],
)

export const publishAttempts = sqliteTable(
  'publish_attempts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    videoId: integer('video_id')
      .notNull()
      .references(() => videos.id),
    /** 'facebook' for the Facebook publisher (all rows before Instagram support), else a platform_posts platform. */
    platform: text('platform').notNull().default('facebook'),
    step: text('step', { enum: ATTEMPT_STEPS }).notNull(),
    startedAt: text('started_at').notNull().default(nowIso),
    endedAt: text('ended_at'),
    outcome: text('outcome', { enum: ATTEMPT_OUTCOMES }),
    httpStatus: integer('http_status'),
    fbErrorCode: integer('fb_error_code'),
    fbErrorSubcode: integer('fb_error_subcode'),
    message: text('message'),
    fbTraceId: text('fb_trace_id'),
  },
  (t) => [index('publish_attempts_video_id_idx').on(t.videoId)],
)

/**
 * One post of a video on a platform other than Facebook (Facebook state stays on `videos`).
 * Content (caption, hashtags) is shared with the video; schedule and state are per platform.
 */
export const platformPosts = sqliteTable(
  'platform_posts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    videoId: integer('video_id')
      .notNull()
      .references(() => videos.id),
    platform: text('platform', { enum: PLATFORMS }).notNull(),
    kind: text('kind', { enum: POST_KINDS }).notNull().default('REELS'),
    action: text('action', { enum: ACTIONS }),
    scheduledAt: text('scheduled_at'), // ISO-8601 UTC
    state: text('state', { enum: POST_STATES }).notNull().default('NEW'),

    /** File actually uploaded (e.g. re-encoded to H.264 for Instagram). */
    uploadPath: text('upload_path'),
    /** Instagram media container id: saved before any bytes are sent. */
    containerId: text('container_id').unique(),
    containerCreatedAt: text('container_created_at'),
    mediaId: text('media_id').unique(),
    permalink: text('permalink'),
    publishSentAt: text('publish_sent_at'),
    /** Since when Instagram answers that the upload doesn't exist (see videos.missingSince). */
    missingSince: text('missing_since'),
    publishedAt: text('published_at'),

    retryCount: integer('retry_count').notNull().default(0),
    nextAttemptAt: text('next_attempt_at'),
    lastErrorCode: text('last_error_code'),
    lastError: text('last_error'),
    lockedBy: text('locked_by'),
    lockExpiresAt: text('lock_expires_at'),

    version: integer('version').notNull().default(1),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    uniqueIndex('platform_posts_video_platform_idx').on(t.videoId, t.platform),
    index('platform_posts_state_idx').on(t.platform, t.state),
    index('platform_posts_publish_sent_idx').on(t.platform, t.publishSentAt),
  ],
)

export const appState = sqliteTable('app_state', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull().default(nowIso),
})

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull().default(nowIso),
})

export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled', 'interrupted'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]

export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    status: text('status', { enum: JOB_STATUSES }).notNull(),
    startedBy: text('started_by').notNull(),
    params: text('params', { mode: 'json' }).$type<unknown>(),
    progress: text('progress', { mode: 'json' }).$type<unknown>(),
    result: text('result', { mode: 'json' }).$type<unknown>(),
    error: text('error'),
    idempotencyKey: text('idempotency_key').unique(),
    createdAt: text('created_at').notNull().default(nowIso),
    startedAt: text('started_at'),
    finishedAt: text('finished_at'),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [index('jobs_status_idx').on(t.status, t.createdAt)],
)

export const jobEvents = sqliteTable(
  'job_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    jobId: text('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    at: text('at').notNull().default(nowIso),
    level: text('level').notNull(),
    message: text('message').notNull(),
    videoId: integer('video_id'),
  },
  (t) => [index('job_events_job_idx').on(t.jobId, t.id)],
)

export const events = sqliteTable('events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  at: text('at').notNull().default(nowIso),
  type: text('type').notNull(),
  data: text('data', { mode: 'json' }).$type<unknown>(),
})

export const auditEvents = sqliteTable(
  'audit_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    at: text('at').notNull().default(nowIso),
    actor: text('actor').notNull(),
    action: text('action').notNull(),
    videoId: integer('video_id'),
    platform: text('platform'),
    message: text('message').notNull(),
  },
  (t) => [index('audit_events_video_idx').on(t.videoId, t.id)],
)

export const postMetrics = sqliteTable(
  'post_metrics',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    videoId: integer('video_id')
      .notNull()
      .references(() => videos.id, { onDelete: 'cascade' }),
    platform: text('platform').notNull(),
    capturedAt: text('captured_at').notNull(),
    metrics: text('metrics', { mode: 'json' }).notNull().$type<Record<string, number>>(),
  },
  (t) => [index('post_metrics_video_idx').on(t.videoId, t.platform, t.capturedAt)],
)

export const accountMetrics = sqliteTable('account_metrics', {
  platform: text('platform').notNull(),
  day: text('day').notNull(),
  metrics: text('metrics', { mode: 'json' }).notNull().$type<Record<string, number>>(),
})

export const captionTemplates = sqliteTable('caption_templates', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  caption: text('caption').notNull(),
  hashtags: text('hashtags', { mode: 'json' }).$type<string[]>(),
  createdAt: text('created_at').notNull().default(nowIso),
})

export const hashtagSets = sqliteTable('hashtag_sets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  hashtags: text('hashtags', { mode: 'json' }).notNull().$type<string[]>(),
  createdAt: text('created_at').notNull().default(nowIso),
})

export type Video = typeof videos.$inferSelect
export type NewVideo = typeof videos.$inferInsert
export type PublishAttempt = typeof publishAttempts.$inferSelect
export type PlatformPost = typeof platformPosts.$inferSelect
export type NewPlatformPost = typeof platformPosts.$inferInsert
export type Job = typeof jobs.$inferSelect
export type JobEvent = typeof jobEvents.$inferSelect
export type AuditEvent = typeof auditEvents.$inferSelect

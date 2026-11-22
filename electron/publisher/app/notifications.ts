import { DateTime } from 'luxon'
import { z } from 'zod'
import type { NotificationPrefs, NotifyTarget } from '@shared/publishing'
import { getAppState } from '../core/db/app-state.js'
import { listPosts } from '../core/db/platform-post-repository.js'
import { videos } from '../core/db/schema.js'
import type { Publisher } from './context.js'
import { instagramMode } from './instagram-direct.js'
import { episodeLabels } from './series-labels.js'
import { overdueFacebook, overdueInstagram } from './views.js'

/*
 * Notifications that help (PLAN rev 20). Problems always notify. "It's live" messages are optional and
 * grouped (a catch-up can post several in a minute); a daily summary is the quiet alternative. Missed
 * posts and an expiring Instagram login notify once (remembered across restarts). Each carries where a
 * click should go.
 */

export const DEFAULT_NOTIFICATIONS: NotificationPrefs = { posts: 'problems', digestAt: '21:00' }

export const NotificationPrefsSchema = z.object({
  posts: z.enum(['problems', 'each', 'digest']),
  digestAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
})

export function notificationPrefs(pub: Publisher): NotificationPrefs {
  try {
    const r = NotificationPrefsSchema.safeParse(JSON.parse(pub.settings.get('app.notifications') ?? 'null'))
    return r.success ? r.data : DEFAULT_NOTIFICATIONS
  } catch {
    return DEFAULT_NOTIFICATIONS
  }
}

export function saveNotificationPrefs(pub: Publisher, prefs: NotificationPrefs): NotificationPrefs {
  const p = NotificationPrefsSchema.parse(prefs)
  pub.settings.set('app.notifications', JSON.stringify(p))
  return p
}

const GROUP_MS = 20_000

interface Live {
  videoId: number
  label: string
  platform: 'facebook' | 'instagram'
}

const announcers = new WeakMap<Publisher, LiveAnnouncer>()

/** The publisher's "it's live" announcer (one per open publishing data). */
export function liveAnnouncer(pub: Publisher): LiveAnnouncer {
  let a = announcers.get(pub)
  if (!a) {
    a = new LiveAnnouncer(pub)
    announcers.set(pub, a)
  }
  return a
}

/** "It's live" messages, grouped over 20 seconds; only sent when the person asked for them. */
export class LiveAnnouncer {
  private pending: Live[] = []
  private timer: NodeJS.Timeout | undefined

  constructor(
    private readonly pub: Publisher,
    private readonly delayMs = GROUP_MS,
  ) {}

  add(videoId: number, platform: 'facebook' | 'instagram'): void {
    if (notificationPrefs(this.pub).posts !== 'each') return
    const v = this.pub.db.select().from(videos).all()
    const label =
      episodeLabels(this.pub, v).get(videoId) ?? v.find((x) => x.id === videoId)?.filename ?? `#${videoId}`
    this.pending.push({ videoId, label, platform })
    if (!this.timer) this.timer = setTimeout(() => this.flush(), this.delayMs)
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    const items = this.pending
    this.pending = []
    if (!items.length) return
    try {
      this.announce(items)
    } catch {
      // the publishing data closed meanwhile (restore, quit): nothing to tell
    }
  }

  private announce(items: Live[]): void {
    const where = (p: Live['platform']) => (p === 'facebook' ? 'Facebook' : 'Instagram')
    if (items.length === 1) {
      const it = items[0]!
      this.pub.notify(`${it.label} is live`, `Posted on ${where(it.platform)}.`, 'info', {
        videoId: it.videoId,
      })
      return
    }
    // The same episode on both platforms reads as one line.
    const lines = new Map<string, Set<string>>()
    for (const it of items) lines.set(it.label, (lines.get(it.label) ?? new Set()).add(where(it.platform)))
    const body = [...lines].map(([label, ps]) => `${label} (${[...ps].join(' + ')})`)
    this.pub.notify(
      `${items.length} posts are live`,
      body.length > 4 ? `${body.slice(0, 4).join(', ')} and ${body.length - 4} more` : body.join(', '),
      'info',
      { screen: 'calendar' },
    )
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.pending = []
  }
}

/** Remembered "already told" markers, kept small. */
function told(pub: Publisher): Set<string> {
  try {
    return new Set(JSON.parse(pub.settings.get('app.notified') ?? '[]') as string[])
  } catch {
    return new Set()
  }
}
function remember(pub: Publisher, keys: Set<string>): void {
  pub.settings.set('app.notified', JSON.stringify([...keys].slice(-500)))
}

const DIGEST_WINDOW_MS = 3 * 3_600_000

/**
 * Runs with the scheduler: the daily summary, missed posts and an Instagram login about to expire.
 * Each is sent once (markers in settings), so restarts don't repeat them.
 */
export function checkNotifications(pub: Publisher): void {
  const prefs = notificationPrefs(pub)
  const now = pub.now()
  const zone = pub.config().publishing.timezone
  const seen = told(pub)
  let changed = false

  // Missed posts: only new ones, once.
  const missed = [
    ...overdueInstagram(pub).map((p) => `missed:ig:${p.id}:${p.scheduledAt}`),
    ...overdueFacebook(pub).map((v) => `missed:fb:${v.id}:${v.scheduledAt}`),
  ]
  const fresh = missed.filter((k) => !seen.has(k))
  if (fresh.length) {
    pub.notify(
      `${fresh.length} post(s) missed their time`,
      'Nothing is posted until you choose: open Home to push them back, reschedule or skip them.',
      'warn',
      { screen: 'home' },
    )
    for (const k of fresh) seen.add(k)
    changed = true
  }

  // An Instagram login (direct) that couldn't be renewed: 7 days and 1 day before it ends, each once.
  // Already inside a day (the app was off for the week), one message covers both.
  if (instagramMode(pub) === 'direct') {
    const expires = Date.parse(getAppState(pub.db, 'instagram_token_expires') ?? '')
    if (Number.isFinite(expires)) {
      const days = (expires - now.getTime()) / 86_400_000
      const due = [7, 1].filter((limit) => days > 0 && days <= limit).map((l) => `expiry:${expires}:${l}`)
      if (due.some((k) => !seen.has(k))) {
        pub.notify(
          'Instagram login ends soon',
          `It ends ${pub.when(new Date(expires))}. Connect Instagram again so posts keep going out.`,
          'warn',
          { screen: 'instagram' },
        )
        for (const k of due) seen.add(k)
        changed = true
      }
    }
  }

  // The daily summary, once a day at its time (yesterday's too, when the time was late in the evening
  // and the check came after midnight), skipped if the app was off for long after it.
  if (prefs.posts === 'digest') {
    const local = DateTime.fromJSDate(now, { zone })
    const [h, m] = prefs.digestAt.split(':').map(Number)
    for (const day of [local, local.minus({ days: 1 })]) {
      const at = day.set({ hour: h ?? 21, minute: m ?? 0, second: 0, millisecond: 0 })
      const k = `digest:${at.toISODate()}`
      const late = local.toMillis() - at.toMillis()
      if (late >= 0 && late <= DIGEST_WINDOW_MS && !seen.has(k)) {
        pub.notify('Today on Reel Studio', digest(pub, at), 'info', { screen: 'calendar' })
        seen.add(k)
        changed = true
        break
      }
    }
  }
  if (changed) remember(pub, seen)
}

/** "3 posted (Facebook 2, Instagram 1), 1 failed. Tomorrow: 4 planned." */
export function digest(pub: Publisher, at: DateTime): string {
  const dayStart = at.startOf('day').toUTC().toISO()!
  const dayEnd = at.endOf('day').toUTC().toISO()!
  const tomorrowEnd = at.plus({ days: 1 }).endOf('day').toUTC().toISO()!
  const all = pub.db.select().from(videos).all()
  const posts = listPosts(pub.db, 'instagram')
  const inDay = (iso: string | null) => Boolean(iso && iso >= dayStart && iso <= dayEnd)
  const fb = all.filter((v) => v.state === 'PUBLISHED' && inDay(v.publishedAt)).length
  const ig = posts.filter((p) => p.state === 'PUBLISHED' && inDay(p.publishedAt)).length
  const failed =
    all.filter((v) => v.state === 'FAILED' && inDay(v.updatedAt)).length +
    posts.filter((p) => p.state === 'FAILED' && inDay(p.updatedAt)).length
  const tomorrow =
    all.filter(
      (v) =>
        v.action === 'SCHEDULE' && v.scheduledAt && v.scheduledAt > dayEnd && v.scheduledAt <= tomorrowEnd,
    ).length +
    posts.filter(
      (p) =>
        p.action === 'SCHEDULE' &&
        !['PUBLISHED', 'SKIPPED', 'FAILED'].includes(p.state) &&
        p.scheduledAt &&
        p.scheduledAt > dayEnd &&
        p.scheduledAt <= tomorrowEnd,
    ).length
  const posted = fb + ig
  return [
    posted ? `${posted} posted (Facebook ${fb}, Instagram ${ig})` : 'Nothing posted today',
    failed ? `${failed} failed` : '',
    `Tomorrow: ${tomorrow ? `${tomorrow} planned` : 'nothing planned'}.`,
  ]
    .filter(Boolean)
    .join(', ')
    .replace(', Tomorrow', '. Tomorrow')
}

export type { NotifyTarget }

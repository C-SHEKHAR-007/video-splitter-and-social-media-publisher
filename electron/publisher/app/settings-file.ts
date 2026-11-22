import { asc, eq, like } from 'drizzle-orm'
import { z } from 'zod'
import { PUBLISHING_SETTING_KEYS, type NotificationPrefs, type SettingsImportView } from '@shared/publishing'
import { setAppState } from '../core/db/app-state.js'
import { appState, captionTemplates, hashtagSets } from '../core/db/schema.js'
import { UserError } from '../core/utils/errors.js'
import type { Publisher } from './context.js'
import { NotificationPrefsSchema, notificationPrefs, saveNotificationPrefs } from './notifications.js'
import { normaliseTags } from './operations.js'
import { cleanSeriesSettings } from './series-labels.js'
import { backupNow } from './tasks.js'

/*
 * Moving to a new computer (PLAN rev 19): a settings file with the publishing settings you changed,
 * caption templates, hashtag sets and series settings. No secrets: the app secret, tokens and storage
 * keys stay in this computer's keyring, so the new one logs in again. Import shows what changes first,
 * makes a backup, then applies what validates.
 */

const FORMAT = 1
/** Never cleared by an import that doesn't mention them (the connection to Meta). */
const CONNECTION = new Set(['FACEBOOK_APP_ID', 'FACEBOOK_OAUTH_PORT', 'GRAPH_API_VERSION'])

const FileSchema = z.object({
  app: z.literal('reel-studio'),
  kind: z.literal('publishing-settings'),
  format: z.number().int().min(1),
  exportedAt: z.string().max(40).optional(),
  settings: z.record(z.string().max(100), z.string().max(2000)).default({}),
  captionTemplates: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        caption: z.string().max(5000),
        hashtags: z.array(z.string().max(200)).max(100).nullish(),
      }),
    )
    .max(1000)
    .default([]),
  hashtagSets: z
    .array(z.object({ name: z.string().min(1).max(200), hashtags: z.array(z.string().max(200)).max(100) }))
    .max(1000)
    .default([]),
  series: z.record(z.string().max(1000), z.record(z.string(), z.unknown())).default({}),
  notifications: z
    .object({ posts: z.enum(['problems', 'each', 'digest']), digestAt: z.string().max(5) })
    .optional(),
})
type SettingsFile = z.infer<typeof FileSchema>

export function exportSettings(pub: Publisher): {
  json: string
  settings: number
  templates: number
  hashtagSets: number
} {
  const settings = pub.settings.storedValues()
  const templates = pub.db
    .select()
    .from(captionTemplates)
    .orderBy(asc(captionTemplates.name))
    .all()
    .map((t) => ({ name: t.name, caption: t.caption, hashtags: t.hashtags ?? [] }))
  const sets = pub.db
    .select()
    .from(hashtagSets)
    .orderBy(asc(hashtagSets.name))
    .all()
    .map((s) => ({ name: s.name, hashtags: s.hashtags }))
  const series: Record<string, unknown> = {}
  for (const row of pub.db.select().from(appState).where(like(appState.key, 'series:%')).all())
    try {
      series[row.key.slice('series:'.length)] = JSON.parse(row.value)
    } catch {
      // a damaged entry is left out
    }
  const file = {
    app: 'reel-studio',
    kind: 'publishing-settings',
    format: FORMAT,
    exportedAt: pub.now().toISOString(),
    note: 'Reel Studio publishing settings. No passwords, tokens or storage keys: on the new computer, enter the Meta app secret and connect Facebook, Instagram and video storage again.',
    settings,
    captionTemplates: templates,
    hashtagSets: sets,
    series,
    notifications: notificationPrefs(pub),
  }
  return {
    json: `${JSON.stringify(file, null, 2)}\n`,
    settings: Object.keys(settings).length,
    templates: templates.length,
    hashtagSets: sets.length,
  }
}

function parse(content: string): SettingsFile {
  let raw: unknown
  try {
    raw = JSON.parse(content)
  } catch {
    throw new UserError('That isn’t a Reel Studio settings file (it isn’t JSON).')
  }
  const looks = raw as { app?: unknown; kind?: unknown; format?: unknown } | null
  if (looks?.app !== 'reel-studio' || looks.kind !== 'publishing-settings')
    throw new UserError('That isn’t a Reel Studio settings file.')
  if (typeof looks.format === 'number' && looks.format > FORMAT)
    throw new UserError('That settings file was made by a newer Reel Studio. Update this app first.')
  const r = FileSchema.safeParse(raw)
  if (!r.success) throw new UserError('That settings file is damaged, so nothing was imported.')
  return r.data
}

const sameTags = (a: readonly string[] | null | undefined, b: readonly string[] | null | undefined) =>
  normaliseTags(a ?? []).join(' ') === normaliseTags(b ?? []).join(' ')
const key = (name: string) => name.trim().toLowerCase()

export async function importSettings(
  pub: Publisher,
  content: string,
  apply: boolean,
): Promise<SettingsImportView> {
  const file = parse(content)
  const shown = new Set<string>(PUBLISHING_SETTING_KEYS)
  const current = pub.settings.view().values
  const stored = pub.settings.storedValues()

  // The file is the whole set: a setting it doesn't mention goes back to its default (empty value),
  // except the connection to Meta, which is only ever set, never cleared.
  const wanted: Record<string, string> = {}
  for (const k of PUBLISHING_SETTING_KEYS) {
    const v = file.settings[k]?.trim()
    if (v) wanted[k] = v
    else if (!CONNECTION.has(k) && stored[k] !== undefined) wanted[k] = ''
  }
  const settings: SettingsImportView['settings'] = []
  const problems: string[] = []
  const ok: Record<string, string> = {}
  for (const [k, v] of Object.entries(wanted)) {
    if ((stored[k] ?? '') === v) continue
    const issues = pub.settings.check({ [k]: v })
    if (issues.length) {
      problems.push(...issues)
      continue
    }
    ok[k] = v
    settings.push({ key: k, from: current[k] ?? null, to: v || pub.settings.view().defaults[k] || '' })
  }
  // Notifications travel too (shown as one line).
  const prefs = notificationPrefs(pub)
  let newPrefs: NotificationPrefs | null = null
  if (file.notifications && JSON.stringify(file.notifications) !== JSON.stringify(prefs)) {
    try {
      newPrefs = NotificationPrefsSchema.parse(file.notifications)
      settings.push({ key: 'notifications', from: describe(prefs), to: describe(newPrefs) })
    } catch {
      problems.push('Notifications: not understood, left as they are')
    }
  }
  const unknown = Object.keys(file.settings).filter((k) => !shown.has(k))
  if (unknown.length) problems.push(`Not used by this version: ${unknown.join(', ')}`)

  const warnings: string[] = []
  if (ok['FACEBOOK_APP_ID'] && stored['FACEBOOK_APP_ID'])
    warnings.push(
      `The Meta app changes to ${ok['FACEBOOK_APP_ID']}: enter its app secret in Settings and connect Facebook again.`,
    )

  const haveTemplates = pub.db.select().from(captionTemplates).all()
  const templates: SettingsImportView['templates'] = { added: [], replaced: [], same: 0 }
  const templateWrites: Array<() => void> = []
  for (const t of file.captionTemplates) {
    const have = haveTemplates.find((h) => key(h.name) === key(t.name))
    const values = { name: t.name.trim(), caption: t.caption, hashtags: normaliseTags(t.hashtags ?? []) }
    if (!have) {
      templates.added.push(values.name)
      templateWrites.push(() => pub.db.insert(captionTemplates).values(values).run())
    } else if (have.caption !== t.caption || !sameTags(have.hashtags, t.hashtags)) {
      templates.replaced.push(values.name)
      templateWrites.push(() =>
        pub.db.update(captionTemplates).set(values).where(eq(captionTemplates.id, have.id)).run(),
      )
    } else templates.same += 1
  }

  const haveSets = pub.db.select().from(hashtagSets).all()
  const sets: SettingsImportView['hashtagSets'] = { added: [], replaced: [], same: 0 }
  const setWrites: Array<() => void> = []
  for (const s of file.hashtagSets) {
    const have = haveSets.find((h) => key(h.name) === key(s.name))
    const values = { name: s.name.trim(), hashtags: normaliseTags(s.hashtags) }
    if (!have) {
      sets.added.push(values.name)
      setWrites.push(() => pub.db.insert(hashtagSets).values(values).run())
    } else if (!sameTags(have.hashtags, s.hashtags)) {
      sets.replaced.push(values.name)
      setWrites.push(() => pub.db.update(hashtagSets).set(values).where(eq(hashtagSets.id, have.id)).run())
    } else sets.same += 1
  }

  const seriesWrites: Array<() => void> = []
  for (const [k, v] of Object.entries(file.series)) {
    const now = pub.db
      .select()
      .from(appState)
      .where(eq(appState.key, `series:${k}`))
      .get()?.value
    // Only well-formed values are taken (a hand-edited file can't break the series lists).
    const next = JSON.stringify(cleanSeriesSettings(v))
    if (now === next) continue
    seriesWrites.push(() => setAppState(pub.db, `series:${k}`, next))
  }

  const view: SettingsImportView = {
    exportedAt: file.exportedAt ?? null,
    settings,
    problems,
    templates,
    hashtagSets: sets,
    series: seriesWrites.length,
    warnings,
    applied: false,
  }
  if (!apply) return view

  const backup = await backupNow(pub, 'before-import')
  if (Object.keys(ok).length) {
    const left = pub.settings.update(ok)
    if (left.length) throw new UserError(`Nothing was imported: ${left.join('; ')}`)
  }
  if (newPrefs) saveNotificationPrefs(pub, newPrefs)
  for (const w of [...templateWrites, ...setWrites, ...seriesWrites]) w()
  pub.audit(
    'you',
    'import-settings',
    `Imported settings: ${settings.length} setting(s), ${templates.added.length + templates.replaced.length} template(s), ${sets.added.length + sets.replaced.length} hashtag set(s), ${seriesWrites.length} series`,
  )
  pub.emit({ type: 'settings' })
  pub.videosChanged([])
  return { ...view, applied: true, backup: backup.split(/[\\/]/).pop() }
}

const describe = (p: NotificationPrefs) =>
  p.posts === 'problems'
    ? 'Only problems'
    : p.posts === 'each'
      ? 'Every post'
      : `Daily summary at ${p.digestAt}`

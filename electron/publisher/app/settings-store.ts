import { eq, inArray } from 'drizzle-orm'
import { PUBLISHING_SETTING_KEYS, type SettingsView } from '@shared/publishing'
import { parseConfig, validateSettings, type AppConfig } from '../core/config/env.js'
import type { Db } from '../core/db/client.js'
import { settings } from '../core/db/schema.js'
import type { TokenStore } from '../core/facebook/token-store.js'
import { nowIso } from '../core/utils/time.js'
import { systemTimezone } from '../core/utils/timezone.js'

/** The app's own values, next to the publishing settings (not shown in Settings → Publishing). */
export type InternalKey =
  | 'app.schedulerPaused'
  | 'app.reelCliPath'
  | 'app.pageProfile'
  | 'app.lastBackupAt'
  | 'app.lastInsightsSync'
  // The last insights sync that was cut short (offline, a rate limit).
  | 'app.insightsTriedAt'
  | 'app.lastReconcileAt'
  | 'app.analyticsGranted'
  | 'app.importedFromReelCli'
  // Instagram direct login and the storage its videos go through (secrets are in the keychain).
  | 'ig.appId'
  | 'storage.endpoint'
  | 'storage.region'
  | 'storage.bucket'
  | 'storage.prefix'
  | 'storage.publicBaseUrl'
  | 'storage.accessKeyId'
  | 'storage.virtualHosted'
  // 's3' (S3, R2 and other S3-compatible services) or 'azure' (Azure Blob Storage).
  | 'storage.provider'
  | 'storage.azure.container'
  | 'app.lastStorageSweep'
  | 'app.lastInstagramRefreshCheck'
  // Notifications: preferences (JSON), what was already told (missed posts, expiry, daily summary).
  | 'app.notifications'
  | 'app.notified'
  // Insights that keep failing (a post deleted on Meta): skipped after 3 failures.
  | 'app.insightsFailures'
  // Platforms whose insights Meta refused for want of permission (JSON list); cleared by a new grant.
  | 'app.insightsNoAccess'

const SHOWN = new Set<string>(PUBLISHING_SETTING_KEYS)

/**
 * Publishing settings live in the database (validated by the rules reel-cli applied to `.env`);
 * the Meta app secret lives in the keychain, never in the database or a response.
 */
export class SettingsStore {
  private cached: AppConfig | undefined

  constructor(
    private readonly db: Db,
    private readonly store: TokenStore,
  ) {}

  /** The configuration the engine runs with. */
  config(): AppConfig {
    if (!this.cached) {
      const values = { ...this.stored(), FACEBOOK_APP_SECRET: this.appSecret() }
      let config: AppConfig
      try {
        config = parseConfig(values)
      } catch {
        // A value that no longer validates (e.g. after an upgrade) falls back to the defaults.
        config = parseConfig({
          FACEBOOK_APP_SECRET: values.FACEBOOK_APP_SECRET,
          TIMEZONE: systemTimezone() ?? undefined,
        })
      }
      // Without the keyring the app secret is missing: read again until it opens.
      if (this.store.locked?.()) return config
      this.cached = config
    }
    return this.cached
  }

  /**
   * Posts are timed in the timezone the data was made in: the computer's for new data, and the old
   * built-in default for data from before 1.0.1, whose plans were made in it.
   */
  fixTimezone(fresh: boolean): void {
    if (this.stored()['TIMEZONE']) return
    this.importValues({ TIMEZONE: (fresh && systemTimezone()) || parseConfig({}).publishing.timezone })
  }

  view(): SettingsView {
    const stored = this.stored()
    const defaults = parseDefaults()
    return {
      values: Object.fromEntries(PUBLISHING_SETTING_KEYS.map((k) => [k, stored[k] ?? defaults[k] ?? ''])),
      defaults,
      secrets: { FACEBOOK_APP_SECRET: Boolean(this.appSecret()) },
    }
  }

  /** The values set by hand (defaults left out). */
  storedValues(): Record<string, string> {
    return this.stored()
  }

  /** The problems `update(values)` would report, without saving anything. */
  check(values: Record<string, string>): string[] {
    const next = { ...this.stored(), ...values }
    for (const [k, v] of Object.entries(next)) if (!v.trim()) delete next[k]
    return validateSettings({ ...next, FACEBOOK_APP_SECRET: this.appSecret() })
  }

  /** Saves what validates; an empty value means "use the default". Returns the problems, if any. */
  update(values: Record<string, string>, appSecret?: string): string[] {
    const unknown = Object.keys(values).filter((k) => !SHOWN.has(k))
    if (unknown.length) return [`Unknown setting(s): ${unknown.join(', ')}`]
    const next = { ...this.stored(), ...values }
    for (const [k, v] of Object.entries(next)) if (!v.trim()) delete next[k]
    const problems = validateSettings({ ...next, FACEBOOK_APP_SECRET: appSecret || this.appSecret() })
    if (problems.length) return problems
    // The secret first: a locked keyring refuses it, and then nothing is half saved.
    if (appSecret !== undefined) {
      if (appSecret.trim()) this.store.set('app-secret', appSecret.trim())
      else this.store.delete('app-secret')
    }
    const at = nowIso()
    for (const [key, entered] of Object.entries(values)) {
      // "Use the default" timezone is this computer's, kept as a value (see fixTimezone).
      const value = entered.trim() || (key === 'TIMEZONE' ? (systemTimezone() ?? '') : '')
      if (value.trim()) {
        this.db
          .insert(settings)
          .values({ key, value: value.trim(), updatedAt: at })
          .onConflictDoUpdate({ target: settings.key, set: { value: value.trim(), updatedAt: at } })
          .run()
      } else {
        this.db.delete(settings).where(eq(settings.key, key)).run()
      }
    }
    this.cached = undefined
    return []
  }

  /** Writes settings without the UI's checks (the reel-cli import validates them itself). */
  importValues(values: Record<string, string>): void {
    const at = nowIso()
    for (const [key, value] of Object.entries(values)) {
      if (!SHOWN.has(key) || !value.trim()) continue
      this.db
        .insert(settings)
        .values({ key, value: value.trim(), updatedAt: at })
        .onConflictDoUpdate({ target: settings.key, set: { value: value.trim(), updatedAt: at } })
        .run()
    }
    this.cached = undefined
  }

  get(key: InternalKey): string | undefined {
    return this.db.select().from(settings).where(eq(settings.key, key)).get()?.value
  }

  set(key: InternalKey, value: string | null): void {
    if (value === null) {
      this.db.delete(settings).where(eq(settings.key, key)).run()
      return
    }
    const at = nowIso()
    this.db
      .insert(settings)
      .values({ key, value, updatedAt: at })
      .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: at } })
      .run()
  }

  appSecret(): string | undefined {
    try {
      return this.store.get('app-secret')
    } catch {
      return undefined
    }
  }

  private stored(): Record<string, string> {
    const rows = this.db
      .select()
      .from(settings)
      .where(inArray(settings.key, [...PUBLISHING_SETTING_KEYS]))
      .all()
    return Object.fromEntries(rows.map((r) => [r.key, r.value]))
  }
}

let defaultsCache: Record<string, string> | undefined

/** Each shown setting's default, as text. */
function parseDefaults(): Record<string, string> {
  if (defaultsCache) return defaultsCache
  const c = parseConfig({})
  defaultsCache = {
    FACEBOOK_APP_ID: '',
    GRAPH_API_VERSION: c.facebook.graphApiVersion,
    FACEBOOK_OAUTH_PORT: String(c.facebook.oauthPort),
    TIMEZONE: systemTimezone() ?? c.publishing.timezone,
    REEL_SLOTS: c.publishing.slots.REEL.join(','),
    VIDEO_SLOTS: c.publishing.slots.VIDEO.join(','),
    QUOTA_PER_24H: String(c.publishing.quotaPer24h),
    DAILY_UPLOAD_LIMIT: String(c.publishing.dailyUploadLimit),
    MIN_UPLOAD_GAP_SECONDS: String(c.publishing.minUploadGapSeconds),
    PUBLISH_CONCURRENCY: String(c.publishing.concurrency),
    MAX_RETRIES: String(c.publishing.maxRetries),
    REEL_MAX_DURATION_S: String(c.publishing.reelMaxDurationS),
    INSTAGRAM_DAILY_LIMIT: String(c.instagram.dailyLimit),
    INSTAGRAM_PREPARE_HOURS: String(c.instagram.prepareHours),
    CATCHUP_GRACE_MINUTES: String(c.instagram.catchupGraceMinutes),
    WORKER_INTERVAL_SECONDS: String(c.publishing.workerIntervalSeconds),
    AUTOPILOT: c.autopilot ? 'on' : 'off',
    LOG_LEVEL: c.logLevel,
  }
  return defaultsCache
}

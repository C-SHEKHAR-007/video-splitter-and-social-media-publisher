import { useMemo, useState } from 'react'
import { CheckCircle2, FolderInput, Pencil, Plus, Save, Trash2, TriangleAlert, XCircle } from 'lucide-react'
import {
  PUBLISHING_SETTING_KEYS,
  type NotificationPrefs,
  type PublishingSettingKey,
  type ReelCliImportPreview,
  type SettingsView,
} from '@shared/publishing'
import { platform } from '@/platform'
import { askConfirm } from '@/store/confirmStore'
import { errorText, pub, usePublishQuery, usePublishStore, act } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { Card, ErrorNote, PageHeader, Spinner } from './ui'
import { BackupsCard, MoveSettingsCard } from './BackupCards'
import { inputClass } from './format'

const LABELS: Record<PublishingSettingKey, { label: string; help: string; options?: string[] }> = {
  FACEBOOK_APP_ID: { label: 'Meta app ID', help: 'From developers.facebook.com → your app' },
  GRAPH_API_VERSION: { label: 'Graph API version', help: 'e.g. v26.0' },
  FACEBOOK_OAUTH_PORT: {
    label: 'Login port',
    help: 'The browser login returns to http://localhost:PORT/callback',
  },
  TIMEZONE: { label: 'Timezone', help: 'Slots and times are in this zone (e.g. Asia/Kolkata)' },
  REEL_SLOTS: {
    label: 'Reel slots',
    help: 'Daily posting times for Reels (remove them all for no fixed times).',
  },
  VIDEO_SLOTS: {
    label: 'Page video slots',
    help: 'Daily posting times for videos longer than the Reel limit.',
  },
  QUOTA_PER_24H: { label: 'Reels per 24 h', help: 'Facebook’s Reels API allows 30; keep a margin' },
  DAILY_UPLOAD_LIMIT: { label: 'Uploads per 24 h', help: 'All uploads, drafts included (anti-spam limit)' },
  MIN_UPLOAD_GAP_SECONDS: { label: 'Gap between uploads (s)', help: 'Also between Instagram posts' },
  PUBLISH_CONCURRENCY: { label: 'Parallel uploads', help: '1 to 5' },
  MAX_RETRIES: { label: 'Retries', help: 'For network hiccups, per step' },
  REEL_MAX_DURATION_S: {
    label: 'Reel max length (s)',
    help: 'Videos up to this length go out as Reels, longer ones as Page videos (unless you pick per video). Meta documents 90 s for the API; Facebook often takes longer Reels.',
  },
  INSTAGRAM_DAILY_LIMIT: { label: 'Instagram posts per 24 h', help: 'Instagram allows 100' },
  INSTAGRAM_PREPARE_HOURS: { label: 'Prepare Instagram (h before)', help: 'Upload and process this early' },
  CATCHUP_GRACE_MINUTES: {
    label: 'Catch-up grace (min)',
    help: 'Later than this, missed posts wait for you',
  },
  WORKER_INTERVAL_SECONDS: { label: 'Background check every (s)', help: '5 to 3600' },
  AUTOPILOT: {
    label: 'Autopilot',
    help: 'Send planned Facebook posts to Facebook by themselves (Facebook posts them at their time), and upload held ones as the limits free up',
    options: ['off', 'on'],
  },
  LOG_LEVEL: { label: 'Log detail', help: '', options: ['error', 'warn', 'info', 'debug'] },
}

export function SettingsScreen() {
  return (
    <div className="space-y-4" data-testid="publish-settings">
      <PageHeader
        title="Settings"
        sub="Publishing, background, templates, backups, moving to a new computer and health."
      />
      <PublishingSettings />
      <div className="grid gap-4 lg:grid-cols-2">
        <BackgroundSettings />
        <NotificationSettings />
        <Health />
        <Templates />
        <HashtagSets />
        <ReelCliImport />
        <BackupsCard />
        <MoveSettingsCard labelOf={(key) => LABELS[key as PublishingSettingKey]?.label ?? key} />
      </div>
    </div>
  )
}

function PublishingSettings() {
  const { data, error } = usePublishQuery('settings', {}, { live: 'settings' })
  if (error) return <ErrorNote>{error}</ErrorNote>
  if (!data) return <Spinner />
  return <SettingsForm data={data} />
}

function SettingsForm({ data }: { data: SettingsView }) {
  const [values, setValues] = useState<Record<string, string>>(data.values)
  // Settings change elsewhere too (a login, a token renewal, another screen): take the new values and
  // keep the fields being edited, instead of starting the form afresh.
  const [base, setBase] = useState(data.values)
  if (JSON.stringify(base) !== JSON.stringify(data.values)) {
    const merged: Record<string, string> = { ...data.values }
    for (const [k, v] of Object.entries(values)) if (v !== base[k]) merged[k] = v
    setBase(data.values)
    setValues(merged)
  }
  const [secret, setSecret] = useState('')
  const [problems, setProblems] = useState<string[]>([])
  const notify = useUiStore((s) => s.notify)
  const changed = Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== data.values[k]))
  const dirty = Object.keys(changed).length > 0 || secret !== ''

  const save = async () => {
    const r = await pub('updateSettings', { values: changed, ...(secret ? { appSecret: secret } : {}) })
    setProblems(r.problems)
    if (r.ok) {
      setSecret('')
      notify('Settings saved')
    }
  }

  const set = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }))
  // Messages name the internal key ("REEL_SLOTS: …"): shown under that field with its own label.
  const problemFor = (key: PublishingSettingKey) =>
    problems.filter((p) => p.startsWith(`${key}:`)).map((p) => p.slice(key.length + 1).trim())
  const loose = problems.filter((p) => !PUBLISHING_SETTING_KEYS.some((k) => p.startsWith(`${k}:`)))

  const field = (key: PublishingSettingKey) => {
    const meta = LABELS[key]
    const value = values[key] ?? ''
    const errors = problemFor(key)
    const control =
      key === 'REEL_SLOTS' || key === 'VIDEO_SLOTS' ? (
        <SlotsEditor
          testId={`setting-${key}`}
          value={value}
          fallback={data.defaults[key] ?? ''}
          onChange={(v) => set(key, v)}
        />
      ) : key === 'TIMEZONE' ? (
        <TimezoneInput value={value} fallback={data.defaults[key] ?? ''} onChange={(v) => set(key, v)} />
      ) : meta.options ? (
        <select
          className={inputClass}
          data-testid={`setting-${key}`}
          value={value}
          onChange={(e) => set(key, e.target.value)}
        >
          {meta.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : (
        <input
          className={inputClass}
          data-testid={`setting-${key}`}
          placeholder={data.defaults[key]}
          value={value}
          onChange={(e) => set(key, e.target.value)}
        />
      )
    return (
      <div key={key} className="grid gap-1" data-testid={`setting-field-${key}`}>
        <span className="flex items-baseline gap-2 text-[13px]">
          <span className="font-medium">{meta.label}</span>
          {value !== '' && data.defaults[key] && value !== data.defaults[key] && (
            <button
              type="button"
              className="ml-auto text-[11px] text-faint hover:text-fg"
              title={`Back to the default (${data.defaults[key] || 'none'})`}
              onClick={() => set(key, '')}
            >
              Reset
            </button>
          )}
        </span>
        {control}
        {errors.length > 0 ? (
          <span className="text-[12px] text-danger" role="alert">
            {errors.join(' ')}
          </span>
        ) : (
          meta.help && (
            <span className="text-[12px] text-faint">
              {meta.help}
              {data.defaults[key] && !meta.options ? ` Empty: ${data.defaults[key]}.` : ''}
            </span>
          )
        )}
      </div>
    )
  }

  return (
    <Card
      title="Publishing"
      action={
        <Button
          variant="primary"
          data-testid="settings-save"
          disabled={!dirty}
          onClick={() => void save().catch((err: unknown) => notify(errorText(err), 'warn'))}
        >
          Save
        </Button>
      }
    >
      <div className="grid gap-5">
        {SECTIONS.map((section) => {
          const body = (
            <div className="grid gap-x-6 gap-y-3 md:grid-cols-2">
              {section.keys.map(field)}
              {section.title === 'Meta app' && (
                <div className="grid gap-1">
                  <span className="text-[13px] font-medium">Meta app secret</span>
                  <input
                    type="password"
                    className={inputClass}
                    data-testid="setting-app-secret"
                    autoComplete="off"
                    placeholder={
                      data.secrets.FACEBOOK_APP_SECRET ? '•••••••• (saved in the keyring)' : 'not set'
                    }
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                  />
                  <span className="text-[12px] text-faint">
                    App settings → Basic. Kept in the system keyring.
                  </span>
                </div>
              )}
            </div>
          )
          return section.advanced ? (
            <details key={section.title} className="group" data-testid="settings-advanced">
              <summary className="cursor-pointer select-none text-[11px] font-semibold uppercase tracking-wider text-muted">
                {section.title}{' '}
                <span className="normal-case tracking-normal text-faint">(rarely needed)</span>
              </summary>
              <div className="mt-3">{body}</div>
            </details>
          ) : (
            <section key={section.title} className="grid gap-3">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                {section.title}
              </h3>
              {body}
            </section>
          )
        })}
      </div>
      {loose.length > 0 && (
        <ul className="mt-3 space-y-0.5 text-danger" role="alert">
          {loose.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </Card>
  )
}

const SECTIONS: Array<{ title: string; keys: PublishingSettingKey[]; advanced?: boolean }> = [
  { title: 'Meta app', keys: ['FACEBOOK_APP_ID'] },
  {
    title: 'Schedule',
    keys: ['TIMEZONE', 'AUTOPILOT', 'REEL_SLOTS', 'VIDEO_SLOTS', 'CATCHUP_GRACE_MINUTES'],
  },
  {
    title: 'Limits',
    keys: [
      'QUOTA_PER_24H',
      'DAILY_UPLOAD_LIMIT',
      'INSTAGRAM_DAILY_LIMIT',
      'MIN_UPLOAD_GAP_SECONDS',
      'REEL_MAX_DURATION_S',
      'INSTAGRAM_PREPARE_HOURS',
    ],
  },
  {
    title: 'Advanced',
    keys: [
      'GRAPH_API_VERSION',
      'FACEBOOK_OAUTH_PORT',
      'PUBLISH_CONCURRENCY',
      'MAX_RETRIES',
      'WORKER_INTERVAL_SECONDS',
      'LOG_LEVEL',
    ],
    advanced: true,
  },
]

/** Posting times as chips: add a time, remove one; "none" for no fixed times. Empty means the default. */
function SlotsEditor(props: {
  value: string
  fallback: string
  testId: string
  onChange: (v: string) => void
}) {
  const [adding, setAdding] = useState('09:00')
  const none = props.value.trim().toLowerCase() === 'none'
  const shown = none
    ? []
    : (props.value || props.fallback)
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
  const usingDefault = !props.value
  const write = (times: string[]) => props.onChange([...new Set(times)].sort().join(','))
  return (
    <div className="grid gap-1.5" data-testid={props.testId}>
      <div className="flex min-h-8 flex-wrap items-center gap-1.5">
        {shown.map((t) => (
          <span
            key={t}
            data-testid="slot-chip"
            className={`flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[12px] ${usingDefault ? 'border-line text-muted' : 'border-accent/40 bg-accent-soft'}`}
          >
            {t}
            <button
              type="button"
              aria-label={`Remove ${t}`}
              className="text-faint hover:text-fg"
              onClick={() => {
                const left = shown.filter((x) => x !== t)
                props.onChange(left.length ? left.join(',') : 'none')
              }}
            >
              <XCircle size={12} />
            </button>
          </span>
        ))}
        {none && <span className="text-[12px] text-muted">No fixed times</span>}
        <input
          type="time"
          aria-label="Add a time"
          className={`${inputClass} h-7 w-[7rem]`}
          data-testid="slot-new"
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
        />
        <Button
          icon={<Plus size={12} />}
          data-testid="slot-add"
          onClick={() => adding && write([...shown, adding])}
        >
          Add
        </Button>
      </div>
      {usingDefault && (
        <span className="text-[11px] text-faint">The default times (change any to make them yours).</span>
      )}
    </div>
  )
}

/** The UTC offset a zone keeps at a moment ("GMT+05:30"), or null for an unknown zone. */
function offsetAt(zone: string, at: Date): string | null {
  try {
    return (
      new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' })
        .formatToParts(at)
        .find((p) => p.type === 'timeZoneName')?.value ?? null
    )
  } catch {
    return null
  }
}

/** Same clock now and in six months (Asia/Calcutta and Asia/Kolkata are one zone). */
function sameClock(a: string, b: string): boolean {
  if (a === b) return true
  const now = new Date()
  const later = new Date(now.getTime() + 182 * 86_400_000)
  const [a0, b0] = [offsetAt(a, now), offsetAt(b, now)]
  return a0 !== null && a0 === b0 && offsetAt(a, later) === offsetAt(b, later)
}

/** The IANA zone, picked from the list, with "this computer's" one click away. */
function TimezoneInput(props: { value: string; fallback: string; onChange: (v: string) => void }) {
  const zones = useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone')
    } catch {
      return []
    }
  }, [])
  const system = Intl.DateTimeFormat().resolvedOptions().timeZone
  const current = props.value || props.fallback
  return (
    <span className="flex items-center gap-2">
      <input
        className={`${inputClass} min-w-0 flex-1`}
        list="reel-timezones"
        data-testid="setting-TIMEZONE"
        placeholder={props.fallback}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      />
      <datalist id="reel-timezones">
        {zones.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
      {!sameClock(current, system) && (
        <Button title={`Use this computer’s timezone (${system})`} onClick={() => props.onChange(system)}>
          Use {system}
        </Button>
      )}
    </span>
  )
}

function BackgroundSettings() {
  const app = usePublishStore((s) => s.app)
  const set = async (patch: { background?: boolean; startAtLogin?: boolean }) =>
    usePublishStore.setState({ app: await platform.publishing.setAppSettings(patch) })
  if (!app) return null
  return (
    <Card title="Background">
      <div className="space-y-2">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="accent-accent"
            checked={app.background}
            onChange={(e) => void set({ background: e.target.checked })}
          />
          Keep publishing in the tray when the window closes (while posts are scheduled)
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="accent-accent"
            checked={app.startAtLogin}
            onChange={(e) => void set({ startAtLogin: e.target.checked })}
          />
          Start in the tray when I log in
        </label>
        {app.mockMeta && (
          <p className="rounded-md border border-warn/40 bg-warn/10 px-2 py-1 text-warn">
            Mock Meta mode: nothing is sent to Facebook or Instagram.
          </p>
        )}
      </div>
    </Card>
  )
}

/** Problems always notify; posts going live and a daily summary are up to you (PLAN rev 20). */
function NotificationSettings() {
  const { data, error } = usePublishQuery('notifications', {}, { live: 'settings' })
  if (error) return <ErrorNote>{error}</ErrorNote>
  if (!data) return null
  return <NotificationForm saved={data} />
}

function NotificationForm({ saved }: { saved: NotificationPrefs }) {
  const notify = useUiStore((s) => s.notify)
  // Shown at once; saved in the background (and taken from outside changes, e.g. an import).
  const [data, setData] = useState(saved)
  const [base, setBase] = useState(saved)
  if (JSON.stringify(base) !== JSON.stringify(saved)) {
    setBase(saved)
    setData(saved)
  }
  const save = (patch: Partial<NotificationPrefs>) => {
    const next = { ...data, ...patch }
    setData(next)
    void pub('setNotifications', next).catch((err: unknown) => {
      setData(saved)
      notify(errorText(err), 'warn')
    })
  }
  const option = (value: typeof data.posts, label: string, extra?: React.ReactNode) => (
    <label className="flex flex-wrap items-center gap-2">
      <input
        type="radio"
        name="notify-posts"
        className="accent-accent"
        data-testid={`notify-${value}`}
        checked={data.posts === value}
        onChange={() => save({ posts: value })}
      />
      {label}
      {extra}
    </label>
  )
  return (
    <Card title="Notifications" testId="notification-settings">
      <p className="mb-2 text-muted">
        Problems always notify: failures, pauses, missed posts and a login about to end. A click opens the
        video or the screen it is about.
      </p>
      <div className="space-y-2">
        {option('problems', 'Only problems')}
        {option('each', 'Also every post as it goes live (several at once come as one message)')}
        {option(
          'digest',
          'Also a summary once a day at',
          <input
            type="time"
            aria-label="Summary time"
            data-testid="notify-digest-at"
            className={`${inputClass} h-7 w-28`}
            value={data.digestAt}
            onChange={(e) => e.target.value && save({ posts: 'digest', digestAt: e.target.value })}
          />,
        )}
      </div>
    </Card>
  )
}

function Health() {
  const { data, error, reload, loading } = usePublishQuery('health', {}, { live: 'settings' })
  return (
    <Card
      title="Health"
      action={<Button onClick={reload}>{loading ? 'Checking…' : 'Check again'}</Button>}
      testId="health"
    >
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Spinner />}
      <ul className="space-y-1.5">
        {data?.map((c) => (
          <li key={c.name} className="flex gap-2">
            {c.status === 'ok' ? (
              <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-ok" />
            ) : c.status === 'warn' ? (
              <TriangleAlert size={15} className="mt-0.5 shrink-0 text-warn" />
            ) : (
              <XCircle size={15} className="mt-0.5 shrink-0 text-danger" />
            )}
            <span className="w-20 shrink-0 font-medium">{c.name}</span>
            <span className="min-w-0 text-muted">{c.detail}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

const tagsOf = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((t) => t.replace(/^#/, ''))
    .filter(Boolean)
const tagsText = (tags: string[]) => tags.map((h) => `#${h}`).join(' ')

/** What a template looks like on a real-looking part (episode 7 of 49 of "Kismat Ki Aankh"). */
function previewCaption(caption: string): string {
  return caption
    .replaceAll('{n}', '7')
    .replaceAll('{part}', '7')
    .replaceAll('{total}', '49')
    .replaceAll('{name}', 'Kismat Ki Aankh')
    .replaceAll('{label}', 'Part 7')
}

function Templates() {
  const { data, reload } = usePublishQuery('captionTemplates', {}, { live: 'none' })
  const [editing, setEditing] = useState<number | null>(null)
  const [name, setName] = useState('')
  const [caption, setCaption] = useState('Part {part}/{total} — {name}')
  const [tags, setTags] = useState('')
  const reset = () => {
    setEditing(null)
    setName('')
    setCaption('Part {part}/{total} — {name}')
    setTags('')
  }
  return (
    <Card title="Caption templates" testId="caption-templates">
      <ul className="mb-3 space-y-1">
        {data?.map((t) => (
          <li
            key={t.id}
            className={`flex items-center gap-2 rounded px-1 ${editing === t.id ? 'bg-accent-soft' : ''}`}
          >
            <span className="w-32 truncate font-medium" title={t.name}>
              {t.name}
            </span>
            <span className="min-w-0 flex-1 truncate text-muted" title={t.caption}>
              {t.caption}
              {t.hashtags.length ? <span className="text-faint"> {tagsText(t.hashtags)}</span> : null}
            </span>
            <button
              type="button"
              aria-label={`Edit ${t.name}`}
              data-testid="template-edit"
              className="text-faint hover:text-fg"
              onClick={() => {
                setEditing(t.id)
                setName(t.name)
                setCaption(t.caption)
                setTags(tagsText(t.hashtags))
              }}
            >
              <Pencil size={14} />
            </button>
            <button
              type="button"
              aria-label={`Delete ${t.name}`}
              className="text-faint hover:text-danger"
              onClick={() =>
                void act(pub('deleteCaptionTemplate', { id: t.id })).then(() => {
                  if (editing === t.id) reset()
                  reload()
                })
              }
            >
              <Trash2 size={14} />
            </button>
          </li>
        ))}
        {data?.length === 0 && <li className="text-muted">None yet.</li>}
      </ul>
      <div className="grid gap-2">
        <input
          className={inputClass}
          placeholder="Name"
          data-testid="template-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <textarea
          rows={2}
          data-testid="template-caption"
          className="rounded-md border border-line bg-app px-2 py-1.5"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
        />
        <input
          className={inputClass}
          placeholder="Hashtags (optional): #story #hindi"
          data-testid="template-tags"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
        />
        <p className="text-[11px] text-faint">
          Tokens: {'{n} {part} {total} {name} {label}'} · e.g. “
          <span className="text-muted" data-testid="template-preview">
            {previewCaption(caption)}
          </span>
          ”
        </p>
        <div className="flex gap-2">
          <Button
            icon={editing ? <Save size={14} /> : <Plus size={14} />}
            data-testid="template-save"
            disabled={!name.trim()}
            onClick={() =>
              void act(
                pub('saveCaptionTemplate', {
                  ...(editing ? { id: editing } : {}),
                  name,
                  caption,
                  hashtags: tagsOf(tags),
                }),
                editing ? 'Template saved' : 'Template added',
              ).then((r) => {
                if (!r) return
                reset()
                reload()
              })
            }
          >
            {editing ? 'Save changes' : 'Add template'}
          </Button>
          {editing && <Button onClick={reset}>Cancel</Button>}
        </div>
      </div>
    </Card>
  )
}

function HashtagSets() {
  const { data, reload } = usePublishQuery('hashtagSets', {}, { live: 'none' })
  const [editing, setEditing] = useState<number | null>(null)
  const [name, setName] = useState('')
  const [tags, setTags] = useState('')
  const reset = () => {
    setEditing(null)
    setName('')
    setTags('')
  }
  const count = tagsOf(tags).length
  return (
    <Card title="Hashtag sets" testId="hashtag-sets">
      <ul className="mb-3 space-y-1">
        {data?.map((s) => (
          <li
            key={s.id}
            className={`flex items-center gap-2 rounded px-1 ${editing === s.id ? 'bg-accent-soft' : ''}`}
          >
            <span className="w-32 truncate font-medium" title={s.name}>
              {s.name}
            </span>
            <span className="min-w-0 flex-1 truncate text-muted" title={tagsText(s.hashtags)}>
              {tagsText(s.hashtags)}
            </span>
            <button
              type="button"
              aria-label={`Edit ${s.name}`}
              data-testid="hashtag-set-edit"
              className="text-faint hover:text-fg"
              onClick={() => {
                setEditing(s.id)
                setName(s.name)
                setTags(tagsText(s.hashtags))
              }}
            >
              <Pencil size={14} />
            </button>
            <button
              type="button"
              aria-label={`Delete ${s.name}`}
              className="text-faint hover:text-danger"
              onClick={() =>
                void act(pub('deleteHashtagSet', { id: s.id })).then(() => {
                  if (editing === s.id) reset()
                  reload()
                })
              }
            >
              <Trash2 size={14} />
            </button>
          </li>
        ))}
        {data?.length === 0 && <li className="text-muted">None yet.</li>}
      </ul>
      <div className="flex gap-2">
        <input
          className={`${inputClass} w-32`}
          placeholder="Name"
          data-testid="hashtag-set-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className={`${inputClass} min-w-0 flex-1`}
          placeholder="#reels #fyp"
          data-testid="hashtag-set-tags"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
        />
        <Button
          icon={editing ? <Save size={14} /> : <Plus size={14} />}
          data-testid="hashtag-set-save"
          disabled={!name.trim() || !count || count > 30}
          onClick={() =>
            void act(
              pub('saveHashtagSet', { ...(editing ? { id: editing } : {}), name, hashtags: tagsOf(tags) }),
              editing ? 'Hashtag set saved' : 'Hashtag set added',
            ).then((r) => {
              if (!r) return
              reset()
              reload()
            })
          }
        >
          {editing ? 'Save' : 'Add'}
        </Button>
        {editing && <Button onClick={reset}>Cancel</Button>}
      </div>
      <p className={`mt-1 text-[11px] ${count > 30 ? 'text-danger' : 'text-faint'}`}>
        {count}/30 hashtags{count > 30 ? ': Instagram takes at most 30' : ''}
      </p>
    </Card>
  )
}

function ReelCliImport() {
  const [preview, setPreview] = useState<ReelCliImportPreview | null>(null)
  const [copy, setCopy] = useState(false)
  const notify = useUiStore((s) => s.notify)
  const openJob = usePublishStore((s) => s.openJob)
  return (
    <Card title="Import from reel-cli" testId="reel-cli-import">
      <p className="mb-2 text-muted">
        Brings over your videos with their history, Facebook and Instagram posts, settings and the Page
        connection. The reel-cli folder is only read, never changed.
      </p>
      <Button
        icon={<FolderInput size={14} />}
        onClick={async () => {
          const dir = await platform.publishing.pickFolder('Choose the reel-cli folder (or its workspace)')
          if (!dir) return
          try {
            setPreview(await pub('reelCliImportPreview', { path: dir }))
          } catch (err) {
            notify(errorText(err), 'warn')
          }
        }}
      >
        Choose the reel-cli folder…
      </Button>
      {preview && (
        <div className="mt-3 space-y-2 rounded-lg border border-line p-3" data-testid="import-preview">
          {preview.problem && <ErrorNote>{preview.problem}</ErrorNote>}
          {preview.ok || preview.videos ? (
            <ul className="text-[12px]">
              <li>
                {preview.videos} video(s), {preview.published} published
              </li>
              <li>{preview.instagramPosts} Instagram post(s)</li>
              <li>
                Page: {preview.pageName ?? 'none'}{' '}
                {preview.hasToken ? '(token found)' : '(no token: connect again after)'}
              </li>
              <li>Settings: {preview.settings.join(', ') || 'none'}</li>
            </ul>
          ) : null}
          {preview.ok && (
            <>
              <label className="flex items-center gap-2 text-muted">
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={copy}
                  onChange={(e) => setCopy(e.target.checked)}
                />
                Copy the videos into the workspace (otherwise they are used where they are)
              </label>
              <Button
                variant="primary"
                onClick={async () => {
                  if (
                    !(await askConfirm({
                      title: 'Import from reel-cli?',
                      message:
                        'The publishing data is backed up first. Background publishing stays paused afterwards until you start it, so compare the counts first.',
                      confirmLabel: 'Import',
                    }))
                  )
                    return
                  const r = await act(pub('importFromReelCli', { path: preview.path, copyVideos: copy }))
                  if (!r) return
                  setPreview(null)
                  openJob(r.jobId)
                }}
              >
                Import
              </Button>
            </>
          )}
        </div>
      )}
    </Card>
  )
}

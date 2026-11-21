import { useState } from 'react'
import { CheckCircle2, DatabaseBackup, FolderInput, Plus, Trash2, TriangleAlert, XCircle } from 'lucide-react'
import {
  PUBLISHING_SETTING_KEYS,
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
import { inputClass } from './format'

const LABELS: Record<PublishingSettingKey, { label: string; help: string; options?: string[] }> = {
  FACEBOOK_APP_ID: { label: 'Meta app ID', help: 'From developers.facebook.com → your app' },
  GRAPH_API_VERSION: { label: 'Graph API version', help: 'e.g. v26.0' },
  FACEBOOK_OAUTH_PORT: {
    label: 'Login port',
    help: 'The browser login returns to http://localhost:PORT/callback',
  },
  TIMEZONE: { label: 'Timezone', help: 'Slots and times are in this zone (e.g. Asia/Kolkata)' },
  REEL_SLOTS: { label: 'Reel slots', help: 'Daily posting times, e.g. 09:00,14:00,20:00 (or none)' },
  VIDEO_SLOTS: { label: 'Page video slots', help: 'For videos longer than the Reel limit' },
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
      <PageHeader title="Settings" sub="Publishing, background, templates, the reel-cli import and health." />
      <PublishingSettings />
      <div className="grid gap-4 lg:grid-cols-2">
        <BackgroundSettings />
        <Health />
        <Templates />
        <HashtagSets />
        <ReelCliImport />
        <Backups />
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
      <div className="grid gap-x-6 gap-y-2.5 md:grid-cols-2">
        {PUBLISHING_SETTING_KEYS.map((key) => {
          const meta = LABELS[key]
          return (
            <label key={key} className="grid grid-cols-[180px_minmax(0,1fr)] items-center gap-2">
              <span className="text-muted" title={meta.help}>
                {meta.label}
              </span>
              {meta.options ? (
                <select
                  className={inputClass}
                  data-testid={`setting-${key}`}
                  value={values[key] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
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
                  value={values[key] ?? ''}
                  title={meta.help}
                  onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
                />
              )}
            </label>
          )
        })}
        <label className="grid grid-cols-[180px_minmax(0,1fr)] items-center gap-2">
          <span className="text-muted">Meta app secret</span>
          <input
            type="password"
            className={inputClass}
            data-testid="setting-app-secret"
            autoComplete="off"
            placeholder={data.secrets.FACEBOOK_APP_SECRET ? '•••••••• (saved in the keyring)' : 'not set'}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
        </label>
      </div>
      {problems.length > 0 && (
        <ul className="mt-3 space-y-0.5 text-danger" role="alert">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </Card>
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

function Templates() {
  const { data, reload } = usePublishQuery('captionTemplates', {}, { live: 'none' })
  const [name, setName] = useState('')
  const [caption, setCaption] = useState('Part {part}/{total} — {name}')
  return (
    <Card title="Caption templates">
      <ul className="mb-3 space-y-1">
        {data?.map((t) => (
          <li key={t.id} className="flex items-center gap-2">
            <span className="w-32 truncate font-medium">{t.name}</span>
            <span className="min-w-0 flex-1 truncate text-muted">{t.caption}</span>
            <button
              type="button"
              aria-label={`Delete ${t.name}`}
              className="text-faint hover:text-danger"
              onClick={() => void act(pub('deleteCaptionTemplate', { id: t.id })).then(reload)}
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
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <textarea
          rows={2}
          className="rounded-md border border-line bg-app px-2 py-1.5"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
        />
        <p className="text-[11px] text-faint">Tokens: {'{part} {total} {name} {label}'}</p>
        <Button
          icon={<Plus size={14} />}
          disabled={!name.trim()}
          onClick={() =>
            void act(pub('saveCaptionTemplate', { name, caption, hashtags: [] })).then(() => {
              setName('')
              reload()
            })
          }
        >
          Add template
        </Button>
      </div>
    </Card>
  )
}

function HashtagSets() {
  const { data, reload } = usePublishQuery('hashtagSets', {}, { live: 'none' })
  const [name, setName] = useState('')
  const [tags, setTags] = useState('')
  return (
    <Card title="Hashtag sets">
      <ul className="mb-3 space-y-1">
        {data?.map((s) => (
          <li key={s.id} className="flex items-center gap-2">
            <span className="w-32 truncate font-medium">{s.name}</span>
            <span className="min-w-0 flex-1 truncate text-muted">
              {s.hashtags.map((h) => `#${h}`).join(' ')}
            </span>
            <button
              type="button"
              aria-label={`Delete ${s.name}`}
              className="text-faint hover:text-danger"
              onClick={() => void act(pub('deleteHashtagSet', { id: s.id })).then(reload)}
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
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className={`${inputClass} min-w-0 flex-1`}
          placeholder="#reels #fyp"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
        />
        <Button
          icon={<Plus size={14} />}
          disabled={!name.trim() || !tags.trim()}
          onClick={() =>
            void act(pub('saveHashtagSet', { name, hashtags: tags.split(/[\s,]+/).filter(Boolean) })).then(
              () => {
                setName('')
                setTags('')
                reload()
              },
            )
          }
        >
          Add
        </Button>
      </div>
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

function Backups() {
  const notify = useUiStore((s) => s.notify)
  return (
    <Card title="Backups">
      <p className="mb-2 text-muted">
        The publishing database is backed up every night and before an import (the last seven are kept in the
        workspace’s publishing/backups folder).
      </p>
      <Button
        icon={<DatabaseBackup size={14} />}
        onClick={() =>
          void pub('backupNow', {})
            .then(() => notify('Backing up…'))
            .catch((err: unknown) => notify(errorText(err), 'warn'))
        }
      >
        Back up now
      </Button>
    </Card>
  )
}

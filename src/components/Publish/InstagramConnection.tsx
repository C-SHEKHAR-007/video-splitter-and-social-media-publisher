import { useState } from 'react'
import {
  CheckCircle2,
  ExternalLink,
  HardDrive,
  KeyRound,
  Link2,
  Loader2,
  LogIn,
  LogOut,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import type { InstagramDirectView, StorageProvider } from '@shared/publishing'
import { platform } from '@/platform'
import { askConfirm } from '@/store/confirmStore'
import { act, pub, usePublishQuery, usePublishStore } from '@/store/publishStore'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/controls'
import { Badge, Card, PlatformMark } from './ui'
import { inputClass, relative, when } from './format'

/**
 * Instagram's connection, on its own (independent of Facebook): either through the Facebook Page
 * (Meta's classic way; uploads straight from this computer), or a direct Instagram login (no Page
 * needed; Instagram fetches each video from your own storage through a temporary link).
 */
export function InstagramConnection() {
  const { data: accounts, reload } = usePublishQuery('accounts', {}, { live: 'settings' })
  const direct = usePublishQuery('instagramDirect', {}, { live: 'settings' })
  const [chosen, setWay] = useState<'page' | 'direct' | null>(null)
  if (!accounts || !direct.data) return null
  const ig = accounts.instagram
  const fb = accounts.facebook
  // Without a Page, the direct login is the only way.
  const way = chosen ?? (fb.connected ? 'page' : 'direct')

  if (ig.connected)
    return (
      <div className="space-y-4" data-testid="instagram-connection">
        <Card
          title={
            <span className="flex items-center gap-1.5">
              <PlatformMark platform="instagram" /> Instagram account
            </span>
          }
          testId="instagram-card"
        >
          <div className="flex flex-wrap items-center gap-3">
            <p className="flex items-center gap-2 text-[15px] font-medium">
              {ig.ready ? (
                <CheckCircle2 size={16} className="text-ok" />
              ) : (
                <XCircle size={16} className="text-warn" />
              )}
              @{ig.username ?? ig.igUserId}
            </p>
            <Badge>{ig.via === 'direct' ? 'direct Instagram login' : 'through the Facebook Page'}</Badge>
            {ig.via === 'direct' && ig.tokenExpiresAt && (
              <span className="text-[12px] text-muted" title={when(ig.tokenExpiresAt)}>
                login valid {relative(ig.tokenExpiresAt).replace(/^in /, 'for ')} · renewed automatically
              </span>
            )}
            <Button
              className="ml-auto"
              icon={<LogOut size={14} />}
              data-testid="disconnect-instagram"
              onClick={async () => {
                if (
                  await askConfirm({
                    title: 'Disconnect Instagram?',
                    message:
                      'Instagram posts stop until you connect again. Facebook is not affected. Posts already live stay live.',
                    confirmLabel: 'Disconnect',
                    tone: 'danger',
                  })
                )
                  void act(pub('disconnectInstagram', {}), 'Instagram disconnected').then(reload)
              }}
            >
              Disconnect
            </Button>
          </div>
          {!ig.ready && (
            <p className="mt-2 text-[12px] text-warn">
              {ig.via === 'direct'
                ? direct.data.storage.ready
                  ? 'The login has expired: log in to Instagram again below.'
                  : 'Set up the video storage below: Instagram fetches each video from there.'
                : 'The Facebook Page it is linked through is not connected: connect the Page on the Facebook screen.'}
            </p>
          )}
        </Card>
        {ig.via === 'direct' && !ig.ready && direct.data.storage.ready && <DirectLogin view={direct.data} />}
        <StorageSetup view={direct.data} via={ig.via ?? 'page'} />
      </div>
    )

  return (
    <div className="space-y-4" data-testid="instagram-connection">
      <Card
        title={
          <span className="flex items-center gap-1.5">
            <PlatformMark platform="instagram" /> Connect Instagram
          </span>
        }
        testId="instagram-card"
      >
        <p className="mb-3 text-muted">
          A professional (Business or Creator) Instagram account. Choose how to connect it; Facebook stays
          separate either way.
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <WayOption
            active={way === 'page'}
            onClick={() => setWay('page')}
            title="Through your Facebook Page"
            detail="The Instagram account linked to your Page. Videos upload straight from this computer, nothing else to set up."
            testId="ig-way-page"
          />
          <WayOption
            active={way === 'direct'}
            onClick={() => setWay('direct')}
            title="Log in to Instagram directly"
            detail="No Facebook Page needed. Instagram fetches each video from your own storage (S3, Cloudflare R2…) through a temporary link."
            testId="ig-way-direct"
          />
        </div>
        {way === 'page' && (
          <div className="mt-3 space-y-2">
            {!fb.connected ? (
              <p className="text-[12px] text-warn">
                Connect your Facebook Page first (Facebook screen), or log in to Instagram directly.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  icon={<Link2 size={14} />}
                  data-testid="link-instagram-page"
                  onClick={() =>
                    void act(pub('connectInstagram', {}), 'Instagram linked through the Page').then(reload)
                  }
                >
                  Link the Page’s Instagram
                </Button>
                <Button
                  onClick={() =>
                    void act(
                      pub('connectFacebook', {
                        withInstagram: true,
                        withAnalytics: accounts.analyticsGranted,
                      }),
                    )
                  }
                  title="When linking says permissions are missing"
                >
                  Grant Instagram permissions
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>
      {way === 'direct' && (
        <>
          <DirectLogin view={direct.data} />
          <StorageSetup view={direct.data} via="direct" />
        </>
      )}
    </div>
  )
}

function WayOption(props: {
  active: boolean
  onClick: () => void
  title: string
  detail: string
  testId: string
}) {
  return (
    <button
      type="button"
      data-testid={props.testId}
      aria-pressed={props.active}
      onClick={props.onClick}
      className={`rounded-lg border p-3 text-left transition-colors ${
        props.active ? 'border-accent/70 bg-accent-soft' : 'border-line bg-app/40 hover:border-faint'
      }`}
    >
      <span className="mb-1 block font-medium">{props.title}</span>
      <span className="block text-[12px] text-muted">{props.detail}</span>
    </button>
  )
}

/** The Instagram app (its own ID and secret) and the two ways to sign in: browser login, or a pasted token. */
function DirectLogin({ view }: { view: InstagramDirectView }) {
  const login = usePublishStore((s) => s.instagramLogin)
  const [appId, setAppId] = useState(view.appId)
  const [secret, setSecret] = useState('')
  const [token, setToken] = useState('')
  const waiting = login.state === 'waiting'
  const saveApp = () =>
    act(pub('saveInstagramDirect', { appId, ...(secret ? { appSecret: secret } : {}) })).then((r) => {
      if (r && !r.ok) throw new Error(r.problems.join(' '))
      setSecret('')
      return r
    })

  return (
    <Card title="Direct Instagram login" testId="ig-direct-login">
      <ol className="mb-3 list-decimal space-y-1 pl-5 text-[12px] text-muted">
        <li>
          In your Meta app, add the <b>Instagram</b> product → <i>API setup with Instagram login</i>. Copy its
          Instagram app ID and secret here (they differ from the Facebook ones).
        </li>
        <li>
          Under <i>Business login settings</i>, add this redirect URL:{' '}
          <code className="rounded bg-app px-1 text-fg">{view.redirectUri}</code>
        </li>
        <li>Log in below, or generate a token in the dashboard (Generate token) and paste it.</li>
      </ol>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[12px] text-muted">
          Instagram app ID
          <input
            className={`${inputClass} w-48`}
            data-testid="ig-app-id"
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            placeholder="1234567890"
          />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-muted">
          Instagram app secret
          <input
            className={`${inputClass} w-56`}
            data-testid="ig-app-secret"
            type="password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder={view.appSecretSet ? '•••••••• (saved in the keyring)' : 'secret'}
          />
        </label>
        <Button data-testid="ig-app-save" onClick={() => void saveApp()}>
          Save
        </Button>
        <Button
          icon={<ExternalLink size={13} />}
          onClick={() => void platform.publishing.openExternal('https://developers.facebook.com/apps')}
        >
          Meta for Developers
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          icon={<LogIn size={14} />}
          data-testid="ig-direct-login-start"
          disabled={!view.appId || !view.appSecretSet || waiting}
          onClick={() => void act(pub('connectInstagramDirect', {}))}
        >
          Log in to Instagram
        </Button>
        {waiting && (
          <>
            <span className="flex items-center gap-1.5 text-[12px] text-muted">
              <Loader2 size={13} className="animate-spin" /> Waiting for you to approve in the browser…
            </span>
            <Button onClick={() => void act(pub('cancelInstagramLogin', {}))}>Cancel</Button>
          </>
        )}
        {login.state === 'failed' && <span className="text-[12px] text-danger">{login.error}</span>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <KeyRound size={14} className="text-muted" />
        <input
          className={`${inputClass} min-w-0 flex-1`}
          data-testid="ig-token"
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="…or paste an Instagram access token (Meta dashboard → Instagram → Generate token)"
        />
        <Button
          data-testid="ig-token-save"
          disabled={token.trim().length < 20}
          onClick={() =>
            void act(
              pub('connectInstagramToken', { token }),
              (a) => `Instagram @${a.instagram.username ?? a.instagram.igUserId} connected`,
            ).then((r) => r && setToken(''))
          }
        >
          Use token
        </Button>
      </div>
    </Card>
  )
}

/**
 * The person's own storage Instagram fetches videos from by a temporary link: needed for every Reel with
 * the direct login; with the Page login it carries Reels over 90 s (up to 15 min). S3-compatible or Azure.
 */
function StorageSetup({ view, via }: { view: InstagramDirectView; via: 'page' | 'direct' }) {
  const s = view.storage
  const [provider, setProvider] = useState<StorageProvider>(s.provider)
  const [form, setForm] = useState({
    endpoint: s.endpoint,
    region: s.region || 'auto',
    bucket: s.bucket,
    prefix: s.prefix || 'reel-studio',
    publicBaseUrl: s.publicBaseUrl,
    accessKeyId: s.accessKeyId,
    virtualHosted: s.virtualHosted,
    secretAccessKey: '',
    azureContainer: s.azureContainer,
    azureConnectionString: '',
  })
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [testing, setTesting] = useState(false)
  // Bumped after each test, so the usage line is read again (the test file came and went meanwhile).
  const [tests, setTests] = useState(0)
  // Direct login can't post without it, so its form is open; for the Page login it's an option.
  const [editing, setEditing] = useState(!s.ready && via === 'direct')
  const title =
    via === 'direct' ? 'Video storage (for the direct login)' : 'Video storage (for Reels over 90 s)'
  const test = async () => {
    setTesting(true)
    const r = await act(pub('testStorage', {}))
    setTesting(false)
    setTests((n) => n + 1)
    if (r)
      setResult(
        r.ok
          ? { ok: true, text: `Works: uploaded, fetched through a temporary link, and removed (${r.url}).` }
          : { ok: false, text: r.error ?? 'Failed' },
      )
  }
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))
  const field = (key: keyof typeof form, label: string, placeholder: string, type = 'text', wide = false) => (
    <label className={`flex flex-col gap-1 text-[12px] text-muted ${wide ? 'md:col-span-2' : ''}`}>
      {label}
      <input
        className={inputClass}
        data-testid={`storage-${key}`}
        type={type}
        value={String(form[key])}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    </label>
  )
  const save = async () => {
    const { secretAccessKey, azureConnectionString, azureContainer, ...s3 } = form
    const storage =
      provider === 'azure'
        ? {
            provider,
            azureContainer,
            prefix: form.prefix,
            ...(azureConnectionString ? { azureConnectionString } : {}),
          }
        : { provider, ...s3, ...(secretAccessKey ? { secretAccessKey } : {}) }
    const r = await act(pub('saveInstagramDirect', { storage }))
    if (r && !r.ok) setResult({ ok: false, text: r.problems.join(' ') })
    else if (r) {
      set({ secretAccessKey: '', azureConnectionString: '' })
      setResult({ ok: true, text: r.view.storage.ready ? 'Saved. Test it to be sure.' : 'Saved.' })
      if (r.view.storage.ready) setEditing(false)
    }
  }
  const testButton = (disabled: boolean) => (
    <Button
      icon={testing ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
      data-testid="storage-test"
      disabled={disabled || testing}
      title="Uploads a small file, downloads it through the link Instagram would get, then deletes it"
      onClick={() => void test()}
    >
      Test
    </Button>
  )
  const resultLine = result && (
    <p data-testid="storage-result" className={`mt-2 text-[12px] ${result.ok ? 'text-ok' : 'text-danger'}`}>
      {result.text}
    </p>
  )

  if (!editing && !s.ready)
    return (
      <Card title={title} testId="ig-storage" action={<Badge>optional</Badge>}>
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-[12px] text-muted">
            Instagram takes Reels up to 90 s uploaded from this computer. With your own storage (Azure Blob or
            S3 / R2), longer Reels, up to 15 min, go by a temporary link instead; shorter ones keep the direct
            upload.
          </p>
          <Button icon={<HardDrive size={13} />} data-testid="storage-setup" onClick={() => setEditing(true)}>
            Set up storage
          </Button>
        </div>
      </Card>
    )

  if (!editing)
    return (
      <Card title={title} testId="ig-storage" action={<Badge tone="ok">ready</Badge>}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 truncate font-mono text-[12px] text-muted" data-testid="storage-where">
            {s.provider === 'azure'
              ? `${s.azureContainer}/${s.prefix || ''} · ${s.azureAccount ?? '?'}.blob.core.windows.net`
              : `${s.bucket}/${s.prefix || ''} · ${s.endpoint.replace(/^https:\/\//, '')}`}
          </span>
          <Button className="ml-auto" onClick={() => setEditing(true)} data-testid="storage-edit">
            Edit
          </Button>
          {testButton(false)}
        </div>
        {s.provider === 'azure' && <StorageUsage key={tests} />}
        {resultLine}
      </Card>
    )

  return (
    <Card
      title={title}
      testId="ig-storage"
      action={s.ready ? <Badge tone="ok">ready</Badge> : <Badge tone="warn">not set up</Badge>}
    >
      <div className="mb-3 max-w-[360px]">
        <Segmented
          value={provider}
          onChange={setProvider}
          options={[
            { value: 'azure', label: 'Azure Blob Storage' },
            { value: 's3', label: 'S3 / R2 (S3-compatible)' },
          ]}
        />
      </div>
      {provider === 'azure' ? (
        <>
          <p className="mb-3 text-[12px] text-muted">
            Each video is uploaded just before it is prepared, Instagram gets a read-only link valid for 24
            hours, and the copy is deleted as soon as Instagram has it. The container can stay private and may
            hold other files: Reel Studio only ever touches its own folder, and clears anything it left there
            for over a day.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            {field(
              'azureConnectionString',
              'Connection string (Storage account → Access keys)',
              s.azureConnectionSet
                ? `•••••••• saved in the keyring (account ${s.azureAccount ?? '?'})`
                : 'DefaultEndpointsProtocol=https;AccountName=…;AccountKey=…;EndpointSuffix=core.windows.net',
              'password',
              true,
            )}
            {field('azureContainer', 'Container', 'reel-studio-media')}
            {field('prefix', 'Folder in the container', 'reel-studio')}
          </div>
        </>
      ) : (
        <>
          <p className="mb-3 text-[12px] text-muted">
            Any S3-compatible bucket: AWS S3, Cloudflare R2, Backblaze B2, Wasabi, MinIO. Each video is
            uploaded just before it is prepared, Instagram is given a link valid for 24 hours, and the copy is
            deleted as soon as Instagram has it. The bucket can stay private. Tip: add a lifecycle rule that
            deletes objects under the prefix after 2 days, as a safety net.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            {field(
              'endpoint',
              'Endpoint',
              'https://<account>.r2.cloudflarestorage.com or https://s3.eu-central-1.amazonaws.com',
              'text',
              true,
            )}
            {field('region', 'Region', 'auto (R2) or e.g. eu-central-1')}
            {field('bucket', 'Bucket', 'my-reels')}
            {field('accessKeyId', 'Access key ID', 'AKIA…')}
            {field(
              'secretAccessKey',
              'Secret access key',
              s.secretSet ? '•••••••• (saved in the keyring)' : 'secret',
              'password',
            )}
            {field('prefix', 'Folder in the bucket', 'reel-studio')}
            {field(
              'publicBaseUrl',
              'Public URL (optional)',
              'https://cdn.example.com: only for a public bucket',
            )}
          </div>
          <label className="mt-2 flex items-center gap-2 text-[12px] text-muted">
            <input
              type="checkbox"
              className="accent-accent"
              checked={form.virtualHosted}
              onChange={(e) => set({ virtualHosted: e.target.checked })}
            />
            Bucket in the host name (bucket.s3…): AWS’s preferred style; leave off for R2 and most others
          </label>
        </>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" data-testid="storage-save" onClick={() => void save()}>
          Save
        </Button>
        {testButton(!s.ready || s.provider !== provider)}
        {(s.ready || via === 'page') && (
          <Button data-testid="storage-cancel" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        )}
      </div>
      {resultLine}
    </Card>
  )
}

/** What Reel Studio holds in the storage now (Azure), and a way to clear its leftovers. */
function StorageUsage() {
  const { data, reload } = usePublishQuery('storageUsage', { clean: false }, { live: 'settings' })
  const [cleaning, setCleaning] = useState(false)
  if (!data) return null
  return (
    <div
      className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-muted"
      data-testid="storage-usage"
    >
      {data.error ? (
        <span className="text-danger">{data.error}</span>
      ) : (
        <span>
          {data.count === 0
            ? 'Nothing of Reel Studio’s is in the container now.'
            : `Reel Studio holds ${data.count} file(s), ${formatBytes(data.bytes)}, still on their way to Instagram or left over.`}
        </span>
      )}
      {data.count > 0 && (
        <Button
          data-testid="storage-clean"
          disabled={cleaning}
          title="Deletes Reel Studio’s files there that are over an hour old (never anything else)"
          onClick={async () => {
            setCleaning(true)
            const r = await act(pub('storageUsage', { clean: true }))
            setCleaning(false)
            if (r) reload()
          }}
        >
          Clean up
        </Button>
      )}
    </div>
  )
}

function formatBytes(n: number): string {
  if (n < 1024 ** 2) return `${Math.max(1, Math.round(n / 1024))} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

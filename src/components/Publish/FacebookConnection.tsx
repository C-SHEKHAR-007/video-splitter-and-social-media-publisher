import { useState, type ReactNode } from 'react'
import { CheckCircle2, Copy, ExternalLink, Loader2, LogOut, ShieldCheck } from 'lucide-react'
import type { VerifyView } from '@shared/publishing'
import { platform } from '@/platform'
import { askConfirm } from '@/store/confirmStore'
import { act as attempt, errorText, pub, usePublishQuery, usePublishStore } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { Badge, Card, ErrorNote, PlatformMark, Spinner } from './ui'
import { inputClass, when } from './format'

/** The Facebook Page connection: connect, verify, switch Page, disconnect, analytics access. */
export function FacebookConnection() {
  const { data, error, reload } = usePublishQuery('accounts', {})
  const login = usePublishStore((s) => s.login)
  const notify = useUiStore((s) => s.notify)
  const [verify, setVerify] = useState<VerifyView | null>(null)
  const [busy, setBusy] = useState(false)
  const [withInstagram, setWithInstagram] = useState(false)

  if (error) return <ErrorNote>{error}</ErrorNote>
  if (!data) return <Spinner />
  const fb = data.facebook
  const connecting = login.state === 'waiting' || login.state === 'choose-page'
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true)
    try {
      await fn()
      if (ok) notify(ok)
      reload()
    } catch (err) {
      notify(errorText(err), 'warn')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-testid="facebook-connection">
      {!fb.appConfigured && <MetaAppSetup onSaved={reload} />}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title={
            <span className="flex items-center gap-1.5">
              <PlatformMark platform="facebook" /> Facebook Page
            </span>
          }
          testId="facebook-card"
        >
          {fb.connected ? (
            <div className="space-y-2">
              <p className="flex items-center gap-2 text-[15px] font-medium">
                <CheckCircle2 size={16} className="text-ok" /> {fb.pageName ?? fb.pageId}
              </p>
              <p className="text-[12px] text-muted">
                Page {fb.pageId} · token in the{' '}
                {fb.tokenStore === 'keychain'
                  ? 'system keyring'
                  : fb.tokenStore === 'file'
                    ? 'private file (no keyring)'
                    : 'memory'}
                {fb.checkedAt ? ` · verified ${when(fb.checkedAt)}` : ''}
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  icon={<ShieldCheck size={14} />}
                  disabled={busy}
                  onClick={() => void act(async () => setVerify(await pub('verifyFacebook', {})))}
                >
                  Verify
                </Button>
                <Button
                  disabled={busy || connecting}
                  onClick={() =>
                    void act(() =>
                      pub('connectFacebook', {
                        withInstagram: data.instagram.connected,
                        withAnalytics: data.analyticsGranted,
                        switchPage: true,
                      }),
                    )
                  }
                >
                  Reconnect / switch Page
                </Button>
                <Button
                  icon={<LogOut size={14} />}
                  disabled={busy}
                  onClick={async () => {
                    if (
                      await askConfirm({
                        title: 'Disconnect the Page?',
                        message:
                          'Its tokens are removed from the keyring. Scheduled Facebook posts stay scheduled on Facebook.',
                        confirmLabel: 'Disconnect',
                        tone: 'danger',
                      })
                    )
                      void act(() => pub('disconnectFacebook', {}), 'Disconnected')
                  }}
                >
                  Disconnect
                </Button>
              </div>
              {verify && (
                <div className="rounded-lg border border-line p-2.5 text-[12px]" data-testid="verify-result">
                  <p className={verify.ok ? 'text-ok' : 'text-danger'}>
                    {verify.ok ? 'The token is valid for publishing.' : verify.problems.join('; ')}
                  </p>
                  <p className="text-muted">
                    {verify.type} · expires {verify.expires === 'never' ? 'never' : when(verify.expires)}
                  </p>
                  <p className="text-faint">{verify.scopes.join(', ')}</p>
                </div>
              )}
            </div>
          ) : fb.keyringLocked ? (
            <div className="space-y-3" data-testid="keyring-locked">
              <p>
                <b>{fb.pageName ?? fb.pageId ?? 'Your account'}</b> is connected, but its login is in your
                system keyring, which is locked or not ready.
              </p>
              <p className="text-muted">
                Unlock the keyring (the “Passwords and Keys” app). Reel Studio tries again by itself; there is
                no need to connect again.
              </p>
              <p className="text-[12px] text-faint">
                No keyring on this computer any more? Disconnect, then connect again: the login is then kept
                in a private file only you can read.
              </p>
              <Button
                disabled={busy}
                onClick={() => void act(() => pub('disconnectFacebook', {}), 'Disconnected')}
              >
                Disconnect
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-muted">Connect the Page you publish to. The login opens in your browser.</p>
              {!fb.appConfigured && (
                <p className="text-[12px] text-warn">
                  First set up your Meta app (step 4 above), then connect.
                </p>
              )}
              <label className="flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  data-testid="connect-with-instagram"
                  checked={withInstagram}
                  onChange={(e) => setWithInstagram(e.target.checked)}
                />
                Also link the Instagram account connected to this Page (or connect Instagram on its own
                screen)
              </label>
              <Button
                variant="primary"
                data-testid="connect-facebook"
                disabled={!fb.appConfigured || busy || connecting}
                onClick={() =>
                  void act(() => pub('connectFacebook', { withInstagram, withAnalytics: false }))
                }
              >
                Connect with Facebook
              </Button>
              <p className="text-[12px] text-faint">
                Declining the Instagram permissions still connects the Page; you can link Instagram later.
              </p>
              <div className="border-t border-line pt-3">
                <p className="mb-2 text-[12px] text-muted">
                  Already connected in reel-cli? Use that Page connection (its token is checked with Facebook
                  first; reel-cli is not changed).
                </p>
                <Button
                  data-testid="use-reel-cli-page"
                  disabled={busy || connecting}
                  onClick={async () => {
                    const dir = await platform.publishing.pickFolder(
                      'Choose the reel-cli folder (or its workspace)',
                    )
                    if (dir)
                      void act(() => pub('useReelCliPage', { path: dir }), 'Connected with reel-cli’s Page')
                  }}
                >
                  Use the Page from reel-cli…
                </Button>
              </div>
            </div>
          )}
          <LoginProgress />
        </Card>

        <Card title="Analytics access">
          {data.analyticsGranted ? (
            <p className="flex items-center gap-2">
              <Badge tone="ok">granted</Badge> Views and reach sync in the background.
            </p>
          ) : (
            <div className="space-y-3">
              <p className="text-muted">
                Views, reach, watch time and engagement need the read_insights and instagram_manage_insights
                permissions. Nothing is posted with them.
              </p>
              <Button
                disabled={!fb.connected || busy || connecting}
                onClick={() =>
                  void act(() =>
                    pub('connectFacebook', { withInstagram: data.instagram.connected, withAnalytics: true }),
                  )
                }
              >
                Grant analytics access
              </Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}

function LoginProgress() {
  const login = usePublishStore((s) => s.login)
  const [pageId, setPageId] = useState('')
  if (login.state === 'idle') return null
  return (
    <div className="mt-3 rounded-lg border border-line bg-app/60 p-3" data-testid="login-progress">
      {login.state === 'waiting' && (
        <div className="space-y-2">
          <p className="flex items-center gap-2">
            <Loader2 size={14} className="animate-spin" /> Waiting for you to approve in the browser…
          </p>
          {login.url && (
            <button
              type="button"
              className="text-[12px] text-accent-fg hover:underline"
              onClick={() => void navigator.clipboard.writeText(login.url)}
            >
              Copy the login link
            </button>
          )}
          <div>
            <Button onClick={() => void attempt(pub('cancelLogin', {}))}>Cancel</Button>
          </div>
        </div>
      )}
      {login.state === 'choose-page' && (
        <div className="space-y-2">
          <p>Which Page should Reel Studio publish to?</p>
          <select
            className="h-8 w-full rounded-md border border-line bg-app px-2"
            value={pageId}
            onChange={(e) => setPageId(e.target.value)}
            aria-label="Page"
          >
            <option value="">Choose…</option>
            {login.pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.id})
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <Button
              variant="primary"
              disabled={!pageId}
              onClick={() => void attempt(pub('choosePage', { pageId }))}
            >
              Use this Page
            </Button>
            <Button onClick={() => void attempt(pub('cancelLogin', {}))}>Cancel</Button>
          </div>
        </div>
      )}
      {login.state === 'done' && (
        <div>
          <p className="text-ok">Connected to “{login.pageName}”.</p>
          {login.note && <p className="mt-1 text-[12px] text-warn">{login.note}</p>}
        </div>
      )}
      {login.state === 'failed' && <p className="text-danger">{login.error}</p>}
    </div>
  )
}

/**
 * The one-time Meta app set-up, step by step, with the exact redirect address to register and the app
 * ID and secret entered right here (they go to Settings and the keyring).
 */
function MetaAppSetup({ onSaved }: { onSaved: () => void }) {
  const settings = usePublishQuery('settings', {}, { live: 'settings' }).data
  const notify = useUiStore((s) => s.notify)
  const [appId, setAppId] = useState('')
  const [secret, setSecret] = useState('')
  const [problems, setProblems] = useState<string[]>([])
  const port = settings?.values.FACEBOOK_OAUTH_PORT || settings?.defaults.FACEBOOK_OAUTH_PORT || '8585'
  const redirect = `http://localhost:${port}/callback`
  const save = async () => {
    const r = await pub('updateSettings', {
      values: { FACEBOOK_APP_ID: appId.trim() },
      ...(secret.trim() ? { appSecret: secret.trim() } : {}),
    })
    setProblems(r.problems)
    if (r.ok) {
      notify('Meta app saved: now connect your Page')
      onSaved()
    }
  }
  const step = (n: number, body: ReactNode) => (
    <li className="flex gap-2.5">
      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent-fg">
        {n}
      </span>
      <div className="min-w-0 flex-1 text-[13px]">{body}</div>
    </li>
  )
  return (
    <Card title="Set up your Meta app (once)" className="mb-4 border-warn/40" testId="meta-app-setup">
      <ol className="grid gap-2.5">
        {step(
          1,
          <>
            Create an app at{' '}
            <button
              type="button"
              className="text-accent-fg hover:underline"
              onClick={() => void platform.publishing.openExternal('https://developers.facebook.com/apps')}
            >
              developers.facebook.com/apps <ExternalLink size={11} className="inline" />
            </button>{' '}
            (type: Business).
          </>,
        )}
        {step(
          2,
          <>
            Add <span className="font-semibold">Facebook Login for Business</span> and register this address
            as a valid OAuth redirect URI:
            <span className="mt-1 flex items-center gap-2">
              <code
                className="rounded bg-fg/[0.06] px-1.5 py-0.5 font-mono text-[12px]"
                data-testid="meta-redirect"
              >
                {redirect}
              </code>
              <Button
                icon={<Copy size={12} />}
                onClick={() => void navigator.clipboard?.writeText(redirect).then(() => notify('Copied'))}
              >
                Copy
              </Button>
            </span>
          </>,
        )}
        {step(
          3,
          <>
            It asks for <span className="font-mono text-[12px]">pages_show_list</span>,{' '}
            <span className="font-mono text-[12px]">pages_read_engagement</span> and{' '}
            <span className="font-mono text-[12px]">pages_manage_posts</span>; for Instagram also{' '}
            <span className="font-mono text-[12px]">instagram_basic</span> and{' '}
            <span className="font-mono text-[12px]">instagram_content_publish</span>. Switch the app to{' '}
            <span className="font-semibold">Live</span> (or add yourself as a tester).
          </>,
        )}
        {step(
          4,
          <>
            Copy the App ID and App secret (App settings → Basic) here:
            <span className="mt-1.5 flex flex-wrap items-center gap-2">
              <input
                className={`${inputClass} w-44`}
                placeholder="App ID"
                inputMode="numeric"
                data-testid="meta-app-id"
                value={appId}
                onChange={(e) => setAppId(e.target.value)}
              />
              <input
                type="password"
                className={`${inputClass} w-56`}
                placeholder="App secret (kept in the keyring)"
                autoComplete="off"
                data-testid="meta-app-secret"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
              <Button
                variant="primary"
                data-testid="meta-app-save"
                disabled={!appId.trim() || !secret.trim()}
                onClick={() => void save().catch((err: unknown) => notify(errorText(err), 'warn'))}
              >
                Save
              </Button>
            </span>
            {problems.length > 0 && <p className="mt-1 text-[12px] text-danger">{problems.join(' ')}</p>}
          </>,
        )}
      </ol>
    </Card>
  )
}

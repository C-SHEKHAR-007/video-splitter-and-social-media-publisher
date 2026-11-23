import type { LoginState } from '@shared/publishing'
import { getAppState } from '../core/db/app-state.js'
import { linkInstagramAccount } from '../core/instagram/connect-service.js'
import { INSTAGRAM_SCOPES } from '../core/instagram/ig-api.js'
import { loginWithBrowser } from '../core/facebook/login-service.js'
import type { FacebookPage } from '../core/facebook/schemas.js'
import { UserError } from '../core/utils/errors.js'
import type { Publisher } from './context.js'

const LOGIN_TIMEOUT_MS = 5 * 60_000
export const ANALYTICS_SCOPES = ['read_insights'] as const
export const INSTAGRAM_ANALYTICS_SCOPES = ['instagram_manage_insights'] as const

/**
 * "Connect with Facebook" without a terminal: the login opens in the browser, the window follows its
 * progress through `login` events, and picks the Page from a list when there are several.
 */
export class LoginController {
  private state: LoginState = { state: 'idle' }
  private abort: AbortController | undefined
  private pick:
    { pages: FacebookPage[]; resolve: (p: FacebookPage) => void; reject: (e: Error) => void } | undefined
  private running: Promise<void> | undefined

  constructor(private readonly pub: Publisher) {}

  current(): LoginState {
    return this.state
  }

  start(opts: { withInstagram: boolean; withAnalytics: boolean; switchPage?: boolean }): LoginState {
    if (this.running) return this.state
    const app = this.pub.appCredentials()
    const extraScopes = [
      ...(opts.withInstagram ? INSTAGRAM_SCOPES : []),
      ...(opts.withAnalytics ? ANALYTICS_SCOPES : []),
      ...(opts.withAnalytics && opts.withInstagram ? INSTAGRAM_ANALYTICS_SCOPES : []),
    ]
    this.abort = new AbortController()
    this.set({ state: 'waiting', url: '' })
    const client = this.pub.client()
    this.running = loginWithBrowser({
      app,
      client,
      db: this.pub.db,
      store: this.pub.store,
      port: this.pub.opts.oauthPort ?? this.pub.config().facebook.oauthPort,
      timeoutMs: this.pub.opts.timing?.loginTimeoutMs ?? LOGIN_TIMEOUT_MS,
      signal: this.abort.signal,
      openUrl: async (url) => {
        this.set({ state: 'waiting', url })
        return this.pub.openUrl(url)
      },
      choosePage: (pages) =>
        new Promise<FacebookPage>((resolve, reject) => {
          this.pick = { pages, resolve, reject }
          this.set({ state: 'choose-page', pages: pages.map((p) => ({ id: p.id, name: p.name })) })
        }),
      print: () => undefined,
      // Adding Instagram or analytics keeps the Page already chosen, unless the point is to switch Page.
      // (Only a Page that is actually connected: a stale page_id must not pin a fresh login.)
      pageId:
        extraScopes.length && !opts.switchPage && this.pub.page()
          ? getAppState(this.pub.db, 'page_id')
          : undefined,
      extraScopes,
      // Facebook works without Instagram or analytics: declining those still connects the Page.
      optionalScopes: extraScopes,
      retryCommand: 'Connect with Facebook again',
    })
      .then(async (result) => {
        let note = ''
        const igDeclined = INSTAGRAM_SCOPES.some((s) => result.declined.includes(s))
        const analyticsDeclined = ANALYTICS_SCOPES.some((s) => result.declined.includes(s))
        if (opts.withInstagram && igDeclined)
          note =
            ' Instagram was not connected: its permissions were not granted (Link Instagram to try again).'
        else if (opts.withInstagram) {
          const page = this.pub.page()
          try {
            if (page) await linkInstagramAccount(this.pub.db, client, page)
          } catch (err) {
            note = ` Instagram: ${(err as Error).message.split('\n')[0] ?? ''}`
          }
        }
        if (opts.withAnalytics && !analyticsDeclined) {
          this.pub.settings.set('app.analyticsGranted', 'true')
          // Reads that failed for want of access are tried again.
          this.pub.settings.set('app.insightsFailures', null)
          this.pub.settings.set('app.insightsNoAccess', null)
        }
        if (opts.withAnalytics && analyticsDeclined) note += ' Analytics access was not granted.'
        this.pub.audit('you', 'facebook-connected', `Connected to Page "${result.page.name}".${note}`)
        this.set({ state: 'done', pageName: result.page.name, note: note.trim() || undefined })
        this.pub.emit({ type: 'settings' })
        this.pub.videosChanged([])
      })
      .catch((err: unknown) => {
        const message = err instanceof UserError || err instanceof Error ? err.message : String(err)
        this.set({ state: 'failed', error: message })
      })
      .finally(() => {
        this.running = undefined
        this.pick = undefined
        this.abort = undefined
      })
    return this.state
  }

  choosePage(pageId: string): LoginState {
    const pick = this.pick
    if (!pick) throw new UserError('No login is waiting for a Page.')
    const page = pick.pages.find((p) => p.id === pageId)
    if (!page) throw new UserError('That Page was not in the list.')
    this.pick = undefined
    this.set({ state: 'waiting', url: '' })
    pick.resolve(page)
    return this.state
  }

  cancel(): LoginState {
    this.pick?.reject(new UserError('Login cancelled.'))
    this.abort?.abort()
    if (!this.running) this.set({ state: 'idle' })
    return this.state
  }

  /** Resolves when the current login (if any) has finished. */
  async settled(): Promise<void> {
    await this.running
  }

  private set(state: LoginState): void {
    this.state = state
    this.pub.emit({ type: 'login', login: state })
  }
}

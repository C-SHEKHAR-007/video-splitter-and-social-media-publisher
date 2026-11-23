import { z } from 'zod'
import { randomBytes } from 'node:crypto'
import { deleteAppState, setAppState } from '../db/app-state.js'
import type { Db } from '../db/client.js'
import { UserError } from '../utils/errors.js'
import { nowIso } from '../utils/time.js'
import {
  buildLoginUrl,
  canPublish,
  debugToken,
  exchangeCodeForUserToken,
  exchangeForLongLivedUserToken,
  listManagedPages,
  missingScopes,
  type AppCredentials,
} from './auth-service.js'
import { startCallbackServer } from './callback-server.js'
import type { GraphClient } from './graph-client.js'
import type { FacebookPage } from './schemas.js'
import type { TokenStore } from './token-store.js'

export interface LoginDeps {
  app: AppCredentials
  client: GraphClient
  db: Db
  store: TokenStore
  port: number
  timeoutMs: number
  /** Open the login URL in a browser; return false if it could not. */
  openUrl: (url: string) => Promise<boolean>
  /** Pick one Page when several are publishable. */
  choosePage: (pages: FacebookPage[]) => Promise<FacebookPage>
  print: (line?: string) => void
  pageId?: string
  noBrowser?: boolean
  /** Permissions requested on top of the Facebook ones (e.g. Instagram publishing). */
  extraScopes?: readonly string[]
  /**
   * Of the extra scopes, those the login can do without: if declined, the Page is still connected and
   * they are reported in `declined` (Facebook publishing doesn't need Instagram's permissions).
   */
  optionalScopes?: readonly string[]
  /** What to suggest when permissions are declined. */
  retryCommand?: string
  /** Cancels waiting for the browser. */
  signal?: AbortSignal
}

export interface LoginResult {
  page: { id: string; name: string }
  storeKind: TokenStore['kind']
  /** Optional permissions the person declined. */
  declined: string[]
}

/**
 * Official browser login (Facebook Login, authorization-code flow):
 * browser → localhost callback → code → user token → long-lived user token → Page token → token store.
 */
export async function loginWithBrowser(deps: LoginDeps): Promise<LoginResult> {
  const state = randomBytes(24).toString('hex')
  const server = await startCallbackServer({
    port: deps.port,
    state,
    timeoutMs: deps.timeoutMs,
    signal: deps.signal,
  })
  let userToken: string
  try {
    const url = buildLoginUrl(deps.app, server.redirectUri, state, deps.extraScopes)
    const opened = !deps.noBrowser && (await deps.openUrl(url))
    deps.print(
      opened
        ? 'Opened Facebook login in your browser. Approve the permissions there.'
        : 'Open this URL in your browser to log in:',
    )
    if (!opened) deps.print(`  ${url}`)
    deps.print(`Waiting for Facebook to redirect back to ${server.redirectUri} …`)
    const code = await server.waitForCode()
    const shortToken = await exchangeCodeForUserToken(deps.client, deps.app, code, server.redirectUri)
    userToken = await exchangeForLongLivedUserToken(deps.client, deps.app, shortToken)
  } finally {
    await server.close()
  }

  const info = await debugToken(deps.client, deps.app, userToken)
  const optional = new Set(deps.optionalScopes ?? [])
  const declined = missingScopes(info.scopes, deps.extraScopes).filter((s) => optional.has(s))
  const missing = missingScopes(info.scopes, deps.extraScopes).filter((s) => !optional.has(s))
  if (missing.length) {
    throw new UserError(
      `Facebook did not grant: ${missing.join(', ')}. ${deps.retryCommand ?? 'Connect with Facebook again'} and allow all requested permissions.`,
    )
  }

  const page = await selectPage(await pagesForLogin(deps.client, userToken, info), deps)
  savePageLogin(deps.db, deps.store, page, userToken)
  return { page: { id: page.id, name: page.name }, storeKind: deps.store.kind, declined }
}

/**
 * The Pages this login can publish to. /me/accounts first; when it comes back empty (Pages owned by a
 * business portfolio are often left out of it), the Pages the person shared in the login window are
 * read one by one: debug_token lists their IDs under granular_scopes. If nothing was shared at all,
 * the error says which account logged in and how to share the Page.
 */
export async function pagesForLogin(
  client: GraphClient,
  userToken: string,
  info: { granular_scopes?: Array<{ scope: string; target_ids?: string[] }> },
): Promise<FacebookPage[]> {
  const listed = await listManagedPages(client, userToken)
  if (listed.some(canPublish)) return listed
  const shared = [
    ...new Set(
      (info.granular_scopes ?? [])
        .filter((g) => ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement'].includes(g.scope))
        .flatMap((g) => g.target_ids ?? []),
    ),
  ].filter((id) => !listed.some((p) => p.id === id))
  const direct: FacebookPage[] = []
  for (const id of shared) {
    try {
      // `tasks` exists only on /me/accounts: asking a Page for it fails (#100). Facebook hands out a
      // Page token only to someone with a role on the Page, and pages_manage_posts was granted for it,
      // so the token is taken as leave to post (Verify and the first publish confirm it).
      const page = await client.get(
        id,
        { fields: 'id,name,access_token' },
        z.object({ id: z.string(), name: z.string(), access_token: z.string() }).loose(),
        { token: userToken },
      )
      direct.push({ ...page, tasks: ['CREATE_CONTENT'] })
    } catch {
      // shared but not readable with this login (no role on it): left out
    }
  }
  const pages = [...listed, ...direct]
  if (pages.length) return pages
  let who = 'this Facebook account'
  try {
    const me = await client.get('me', { fields: 'name' }, z.object({ name: z.string().optional() }).loose(), {
      token: userToken,
    })
    if (me.name) who = `“${me.name}”`
  } catch {
    // the name is only for the message
  }
  throw new UserError(
    shared.length
      ? `You logged in as ${who}. Facebook shared ${shared.length} Page(s) with the app, but this account has no role on them that lets it post. Log in with the account that manages the Page.`
      : `You logged in as ${who}, but no Page was shared with the app. Connect again and, in the Facebook window, choose “Edit access” (or “Edit previous settings”) and tick your Page. ` +
          'Already approved without it? Remove the app in Facebook → Settings → Business integrations, then connect again. ' +
          'Also check it is the Facebook account that manages the Page.',
  )
}

export async function selectPage(
  pages: FacebookPage[],
  deps: Pick<LoginDeps, 'pageId' | 'choosePage'>,
): Promise<FacebookPage> {
  if (!pages.length)
    throw new UserError(
      'This Facebook account does not manage any Pages (or did not share them during login).',
    )
  if (deps.pageId) {
    const page = pages.find((p) => p.id === deps.pageId)
    if (!page)
      throw new UserError(
        `Page ${deps.pageId} is not among the Pages shared at login: ${pages.map((p) => `${p.name} (${p.id})`).join(', ')}`,
      )
    if (!canPublish(page))
      throw new UserError(`You cannot publish to "${page.name}": your role lacks the CREATE_CONTENT task.`)
    return page
  }
  const usable = pages.filter(canPublish)
  if (!usable.length)
    throw new UserError('None of your Pages allow you to create content (CREATE_CONTENT task missing).')
  return usable.length === 1 ? (usable[0] as FacebookPage) : deps.choosePage(usable)
}

/** Stores the Page token (+ user token for switching Pages later) and remembers the selected Page. */
export function savePageLogin(db: Db, store: TokenStore, page: FacebookPage, userToken?: string): void {
  store.set(`page:${page.id}`, page.access_token)
  if (userToken) store.set('user', userToken)
  setAppState(db, 'page_id', page.id)
  setAppState(db, 'page_name', page.name)
  setAppState(db, 'token_checked_at', nowIso())
}

export function logout(db: Db, store: TokenStore, pageId: string | undefined): void {
  if (pageId) store.delete(`page:${pageId}`)
  store.delete('user')
  for (const key of ['page_id', 'page_name', 'token_checked_at'] as const) deleteAppState(db, key)
}

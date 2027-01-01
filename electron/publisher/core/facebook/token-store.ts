import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { Entry } from '@napi-rs/keyring'
import { UserError } from '../utils/errors.js'

export type TokenKey =
  | 'user'
  // Written and removed again to see whether the keyring works.
  | 'probe'
  | 'app-secret'
  | `page:${string}`
  // Instagram direct login (Instagram API with Instagram Login) and the storage its videos go through.
  | 'instagram-user'
  | 'instagram-app-secret'
  | 'storage-secret-key'
  | 'storage-azure-connection'

/** Where Facebook tokens live. Never the database, CSV or logs. */
export interface TokenStore {
  readonly kind: 'keychain' | 'file' | 'memory'
  get(key: TokenKey): string | undefined
  set(key: TokenKey, value: string): void
  delete(key: TokenKey): void
  /** True while a connected login can't be read: the keyring is locked or not ready. */
  locked?(): boolean
}

/** The app's own keychain entries. */
export const KEYCHAIN_SERVICE = 'reel-studio-publishing'
/** Where reel-cli kept its tokens (read once by the import, never written). */
export const REEL_CLI_KEYCHAIN_SERVICE = 'reel-cli'

export class KeychainTokenStore implements TokenStore {
  readonly kind = 'keychain'
  constructor(private readonly service: string = KEYCHAIN_SERVICE) {}
  get(key: TokenKey): string | undefined {
    return new Entry(this.service, key).getPassword() ?? undefined
  }
  set(key: TokenKey, value: string): void {
    new Entry(this.service, key).setPassword(value)
  }
  delete(key: TokenKey): void {
    try {
      new Entry(this.service, key).deletePassword()
    } catch {
      // already absent
    }
  }
}

/** Reads one of reel-cli's keychain entries without changing it (for the one-time import). */
export function readReelCliSecret(key: TokenKey): string | undefined {
  try {
    return new Entry(REEL_CLI_KEYCHAIN_SERVICE, key).getPassword() ?? undefined
  } catch {
    return undefined
  }
}

/** Fallback when no OS keychain is available: a JSON file readable only by the current user. */
export class FileTokenStore implements TokenStore {
  readonly kind = 'file'
  constructor(private readonly file: string) {}
  private read(): Record<string, string> {
    return existsSync(this.file)
      ? (JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, string>)
      : {}
  }
  private write(data: Record<string, string>): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(data, null, 2), { mode: 0o600 })
    chmodSync(this.file, 0o600)
  }
  get(key: TokenKey): string | undefined {
    return this.read()[key]
  }
  set(key: TokenKey, value: string): void {
    this.write({ ...this.read(), [key]: value })
  }
  delete(key: TokenKey): void {
    const data = this.read()
    if (!(key in data)) return
    this.write(Object.fromEntries(Object.entries(data).filter(([k]) => k !== key)))
  }
}

export class MemoryTokenStore implements TokenStore {
  readonly kind = 'memory'
  private readonly data = new Map<string, string>()
  get(key: TokenKey): string | undefined {
    return this.data.get(key)
  }
  set(key: TokenKey, value: string): void {
    this.data.set(key, value)
  }
  delete(key: TokenKey): void {
    this.data.delete(key)
  }
}

/** Waits between looks at a keyring that failed: each look may show the system's "unlock" prompt. */
const KEYRING_RETRY_MS = [60_000, 120_000, 300_000, 900_000]

export const KEYRING_LOCKED =
  'The system keyring is locked or not ready, so your login can’t be saved safely. Unlock it and try again.'

export interface KeyringFirstOptions {
  /** The logins the database says exist (the connected Page's token, the direct Instagram login). */
  connected?: () => TokenKey[]
  keychain?: TokenStore
  /** False: this session has no secret service to talk to (see `hasSessionBus`). */
  available?: () => boolean
  now?: () => number
}

/**
 * The system keyring, with a private file for computers that have none.
 *
 * "Not ready" is not "none": at login the keyring may still be locked. While a connected login isn't in
 * the file, it must be in the keyring, so nothing is written to the file behind the user's back; the
 * keyring is asked again until it opens. Logins already in the file (no keyring when they were saved)
 * keep working, also once a keyring appears.
 */
export class KeyringFirstTokenStore implements TokenStore {
  private failures = 0
  private retryAt = 0
  private readonly keychain: TokenStore
  private readonly connected: () => TokenKey[]
  private readonly available: () => boolean
  private readonly now: () => number

  constructor(
    private readonly file: TokenStore,
    opts: KeyringFirstOptions = {},
  ) {
    this.keychain = opts.keychain ?? new KeychainTokenStore()
    this.connected = opts.connected ?? (() => [])
    this.available = opts.available ?? hasSessionBus
    this.now = opts.now ?? Date.now
    this.probe()
  }

  get kind(): 'keychain' | 'file' {
    return this.failures && this.fileAllowed() ? 'file' : 'keychain'
  }

  /** A connected login can't be read because the keyring is locked or not ready (yet). */
  locked(): boolean {
    this.retry()
    return this.failures > 0 && !this.fileAllowed()
  }

  get(key: TokenKey): string | undefined {
    this.retry()
    if (!this.failures) {
      try {
        const value = this.keychain.get(key)
        if (value !== undefined) return value
      } catch {
        this.failed()
      }
    }
    const kept = this.file.get(key)
    if (kept === undefined && this.failures && !this.fileAllowed()) throw new UserError(KEYRING_LOCKED)
    return kept
  }

  set(key: TokenKey, value: string): void {
    // Saving is the user's own action: ask the keyring now, whatever happened before.
    if (this.failures) this.probe()
    if (!this.failures) {
      try {
        this.keychain.set(key, value)
        this.file.delete(key)
        return
      } catch {
        this.failed()
      }
    }
    if (!this.fileAllowed()) throw new UserError(KEYRING_LOCKED)
    this.file.set(key, value)
  }

  delete(key: TokenKey): void {
    if (this.available()) this.keychain.delete(key)
    this.file.delete(key)
  }

  /** The file may be used when it already holds every connected login, or nothing is connected yet. */
  private fileAllowed(): boolean {
    return this.connected().every((key) => this.file.get(key) !== undefined)
  }

  /** Asks a keyring that failed again, when it is time and a login depends on it. */
  private retry(): void {
    if (this.failures && this.now() >= this.retryAt && !this.fileAllowed()) this.probe()
  }

  private probe(): void {
    try {
      if (!this.available()) throw new Error('no session bus')
      this.keychain.set('probe', 'ok')
      this.keychain.delete('probe')
      this.failures = 0
    } catch {
      this.failed()
    }
  }

  private failed(): void {
    this.retryAt = this.now() + KEYRING_RETRY_MS[Math.min(this.failures, KEYRING_RETRY_MS.length - 1)]!
    this.failures += 1
  }
}

/**
 * Without a desktop session bus the keyring library quietly uses the kernel's key storage, which is
 * emptied at the next restart: then the private file is the safer place.
 */
export function hasSessionBus(
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
): boolean {
  if (process.platform !== 'linux') return true
  const address = env['DBUS_SESSION_BUS_ADDRESS']
  if (address) {
    const path = /unix:path=([^,;]+)/.exec(address)?.[1]
    return path ? exists(decodeURIComponent(path)) : address.startsWith('unix:')
  }
  return Boolean(env['XDG_RUNTIME_DIR']) && exists(`${env['XDG_RUNTIME_DIR']}/bus`)
}

export function createTokenStore(fallbackFile: string, connected: () => TokenKey[]): TokenStore {
  return new KeyringFirstTokenStore(new FileTokenStore(fallbackFile), { connected })
}

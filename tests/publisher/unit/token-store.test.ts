import { beforeEach, describe, expect, it } from 'vitest'
import {
  hasSessionBus,
  KeyringFirstTokenStore,
  KEYRING_LOCKED,
  MemoryTokenStore,
  type TokenKey,
} from '../../../electron/publisher/core/facebook/token-store.js'

// The system keyring may be locked when the app starts at login. That is not "no keyring": nothing may
// land in the plain file while a login is connected. All stores here are in memory.
class FakeKeyring extends MemoryTokenStore {
  shut = false
  asked = 0
  private check(): void {
    this.asked += 1
    if (this.shut) throw new Error('locked')
  }
  override get(key: TokenKey) {
    this.check()
    return super.get(key)
  }
  override set(key: TokenKey, value: string) {
    this.check()
    super.set(key, value)
  }
  override delete(key: TokenKey) {
    if (!this.shut) super.delete(key)
  }
}

let keyring: FakeKeyring
let file: MemoryTokenStore
let connected: TokenKey[]
let now: number
const open = (available = true) =>
  new KeyringFirstTokenStore(file, {
    keychain: keyring,
    connected: () => connected,
    available: () => available,
    now: () => now,
  })

beforeEach(() => {
  keyring = new FakeKeyring()
  file = new MemoryTokenStore()
  connected = []
  now = 0
})

describe('KeyringFirstTokenStore', () => {
  it('uses the keyring when it works, and never the file', () => {
    const store = open()
    store.set('page:1', 'T')
    expect(store.kind).toBe('keychain')
    expect(store.get('page:1')).toBe('T')
    expect(file.get('page:1')).toBeUndefined()
    expect(keyring.get('probe')).toBeUndefined()
  })

  it('locked at the start with a Page connected: says so, writes nothing to the file, and recovers', () => {
    keyring.set('page:1', 'T')
    keyring.shut = true
    connected = ['page:1']
    const store = open()
    expect(store.locked()).toBe(true)
    expect(store.kind).toBe('keychain')
    expect(() => store.get('page:1')).toThrow(KEYRING_LOCKED)
    expect(() => store.set('app-secret', 'S')).toThrow(KEYRING_LOCKED)
    expect(file.get('app-secret')).toBeUndefined()

    keyring.shut = false
    now += 20 * 60_000
    expect(store.locked()).toBe(false)
    expect(store.get('page:1')).toBe('T')
  })

  it('does not ask a locked keyring over and over (each time may show a prompt)', () => {
    keyring.shut = true
    connected = ['page:1']
    const store = open()
    const before = keyring.asked
    for (let i = 0; i < 50; i++) expect(() => store.get('page:1')).toThrow()
    expect(keyring.asked).toBe(before)
    now += 61_000
    expect(store.locked()).toBe(true)
    expect(keyring.asked).toBe(before + 1)
  })

  it('saving asks the keyring right away: unlocked meanwhile, it just works', () => {
    keyring.shut = true
    connected = ['page:1']
    const store = open()
    keyring.shut = false
    store.set('page:1', 'new')
    expect(keyring.get('page:1')).toBe('new')
    expect(store.locked()).toBe(false)
  })

  it('no keyring on this computer and nothing connected: the private file, as before', () => {
    keyring.shut = true
    const store = open()
    store.set('page:1', 'T')
    connected = ['page:1']
    expect(store.kind).toBe('file')
    expect(store.locked()).toBe(false)
    expect(store.get('page:1')).toBe('T')
    store.set('user', 'U') // connected through the file: it goes on using it
    expect(file.get('user')).toBe('U')
  })

  it('logins saved in the file keep working once a keyring appears, and move to it when saved again', () => {
    file.set('page:1', 'from file')
    connected = ['page:1']
    const store = open()
    expect(store.get('page:1')).toBe('from file')
    store.set('page:1', 'new')
    expect(keyring.get('page:1')).toBe('new')
    expect(file.get('page:1')).toBeUndefined()
  })

  it('disconnecting removes the login from both', () => {
    file.set('page:1', 'a')
    keyring.set('page:1', 'b')
    const store = open()
    store.delete('page:1')
    expect(file.get('page:1')).toBeUndefined()
    expect(keyring.get('page:1')).toBeUndefined()
  })

  it('without a session bus the keyring library is not used (it would forget at the next restart)', () => {
    const store = open(false)
    store.set('page:1', 'T')
    expect(keyring.asked).toBe(0)
    expect(file.get('page:1')).toBe('T')
  })
})

describe.runIf(process.platform === 'linux')('hasSessionBus', () => {
  const there = (path: string) => path === '/run/user/1000/bus'
  it('finds the bus by its address or in the runtime folder', () => {
    const address = 'unix:path=/run/user/1000/bus'
    expect(hasSessionBus({ DBUS_SESSION_BUS_ADDRESS: address }, there)).toBe(true)
    expect(hasSessionBus({ DBUS_SESSION_BUS_ADDRESS: 'unix:abstract=/tmp/dbus-x,guid=1' }, there)).toBe(true)
    expect(hasSessionBus({ XDG_RUNTIME_DIR: '/run/user/1000' }, there)).toBe(true)
  })
  it('says no when there is none', () => {
    expect(hasSessionBus({}, there)).toBe(false)
    expect(hasSessionBus({ DBUS_SESSION_BUS_ADDRESS: 'unix:path=/gone' }, there)).toBe(false)
    expect(hasSessionBus({ DBUS_SESSION_BUS_ADDRESS: 'disabled:' }, there)).toBe(false)
  })
})

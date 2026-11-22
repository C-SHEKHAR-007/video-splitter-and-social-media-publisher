import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { cleanSnapEnv } from '../../scripts/cleanSnapEnv.mjs'
import { launchApp, type AppHandle } from './app'

// Update hand-over: launching a newer installed copy while an older one runs (often in the tray) quits
// the old one and starts the new one. Tests stand in for "installed" and the version
// (REEL_HANDOVER_TEST, REEL_VERSION_OVERRIDE; dev builds only).
const ROOT = resolve(__dirname, '..', '..')
const electron = createRequire(__filename)('electron') as unknown as string
const home = mkdtempSync(join(tmpdir(), 'reel-handover-'))
const env = (more: Record<string, string> = {}) =>
  ({
    ...cleanSnapEnv(process.env),
    REEL_HOME: home,
    REEL_WORKSPACE: join(home, 'workspace'),
    REEL_QUIT_WITHOUT_ASKING: '1',
    REEL_HANDOVER_TEST: '1',
    ...more,
  }) as Record<string, string>
/** A second launch: it finds the lock taken, passes its launch data and quits. */
const launchSecond = (more: Record<string, string>) =>
  spawnSync(electron, [ROOT], { env: env(more), timeout: 30_000, stdio: 'ignore' }).status
const instances = () =>
  existsSync(join(home, 'instances.log'))
    ? readFileSync(join(home, 'instances.log'), 'utf8').trim().split('\n').filter(Boolean)
    : []
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

let h: AppHandle
const started: number[] = []
afterAll(async () => {
  await h?.close().catch(() => {})
  for (const line of instances()) {
    const pid = Number(line.split(' ')[0])
    if (!alive(pid)) continue
    process.kill(pid)
    // It stops its publisher first: wait before deleting the folder it writes to.
    for (let i = 0; i < 100 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100))
  }
  rmSync(home, { recursive: true, force: true })
})

describe('Update hand-over', () => {
  it('an older or a dev launch just brings the running window forward', async () => {
    h = await launchApp({ home, env: { REEL_HANDOVER_TEST: '1' }, start: 'home' })
    await expect.poll(() => instances().length, { timeout: 20_000 }).toBe(1)
    started.push(Number(instances()[0]!.split(' ')[0]))
    expect(launchSecond({ REEL_VERSION_OVERRIDE: '0.0.1' })).toBe(0)
    expect(launchSecond({ REEL_HANDOVER_TEST: '0', REEL_VERSION_OVERRIDE: '99.0.0' })).toBe(0)
    await new Promise((r) => setTimeout(r, 1500))
    expect(h.app.process().exitCode).toBeNull()
    expect(instances()).toHaveLength(1)
  }, 60_000)

  it('a newer installed copy takes over: the old one quits and the new one starts', async () => {
    const exited = new Promise<void>((r) => h.app.process().once('exit', () => r()))
    expect(launchSecond({ REEL_VERSION_OVERRIDE: '99.0.0' })).toBe(0)
    await exited
    expect(h.logs.some((l) => l.includes('handing over'))).toBe(true)
    // The relaunched copy is the one passed along (same program and arguments).
    await expect.poll(() => instances().length, { timeout: 30_000 }).toBe(2)
    const pid = Number(instances()[1]!.split(' ')[0])
    expect(pid).not.toBe(started[0])
    expect(alive(pid)).toBe(true)
  }, 90_000)
})

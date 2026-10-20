import { describe, expect, it } from 'vitest'
import { parseConfig } from '../../../electron/publisher/core/config/env.js'
import { setAppState } from '../../../electron/publisher/core/db/app-state.js'
import { openDatabase } from '../../../electron/publisher/core/db/client.js'
import { runChecks, type RunCommand } from '../../../electron/publisher/core/doctor/checks.js'
import { MemoryTokenStore } from '../../../electron/publisher/core/facebook/token-store.js'
import { MIGRATION_COUNT } from '../helpers.js'

const allBinaries: RunCommand = async (cmd) => `${cmd} version 7.1 Copyright (c) 2000-2026\nmore`
const noBinaries: RunCommand = async () => {
  throw new Error('ENOENT')
}
const byName = (results: Awaited<ReturnType<typeof runChecks>>) =>
  Object.fromEntries(results.map((r) => [r.name, r]))

function setup(env: Record<string, string> = {}) {
  const handle = openDatabase(':memory:')
  const tokenStore = new MemoryTokenStore()
  return { handle, tokenStore, config: parseConfig(env), ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }
}

describe('Health checks', () => {
  it('passes on a fresh database, and says what to do to publish', async () => {
    const deps = setup()
    const r = byName(await runChecks({ ...deps, run: allBinaries }))
    expect(r.ffmpeg).toMatchObject({ status: 'ok', detail: 'ffmpeg version 7.1' })
    expect(r.database).toMatchObject({ status: 'ok', detail: `0 video(s), ${MIGRATION_COUNT} migration(s)` })
    expect(r.keychain?.status).toBe('ok')
    expect(r.facebook).toMatchObject({
      status: 'warn',
      detail: expect.stringContaining('Settings → Publishing'),
    })
    expect(r.instagram?.detail).toContain('Instagram screen')
    deps.handle.close()
  })

  it('fails without ffmpeg and warns while publishing is paused', async () => {
    const deps = setup()
    setAppState(deps.handle.db, 'publishing_paused', 'true')
    setAppState(deps.handle.db, 'paused_reason', 'Facebook error 368')
    const r = byName(await runChecks({ ...deps, run: noBinaries }))
    expect(r.ffprobe?.status).toBe('fail')
    expect(r.database).toMatchObject({ status: 'warn', detail: expect.stringContaining('Resume publishing') })
    deps.handle.close()
  })

  it('shows the connected Page and when it was verified', async () => {
    const deps = setup({ FACEBOOK_APP_ID: '123', FACEBOOK_APP_SECRET: 's' })
    setAppState(deps.handle.db, 'page_id', '99')
    setAppState(deps.handle.db, 'page_name', 'Reel Viral Page')
    setAppState(deps.handle.db, 'token_checked_at', '2026-10-20T10:00:00Z')
    deps.tokenStore.set('page:99', 'tok')
    const r = byName(await runChecks({ ...deps, run: allBinaries }))
    expect(r.facebook).toMatchObject({
      status: 'ok',
      detail: 'Page "Reel Viral Page" (99); last verified 2026-10-20',
    })
    deps.handle.close()
  })
})

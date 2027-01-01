import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { CallResult, MainToPublisher, PublisherToMain } from '@shared/publishing'
import { makeTempDir } from '../helpers.js'

// The publisher process itself (mock Meta, no scheduler), with a stand-in for its port to main.
const tmp = makeTempDir()
const root = join(tmp.dir, 'disk', 'Reel Studio')
const sent: PublisherToMain[] = []
let deliver: (msg: MainToPublisher) => void
let nextId = 1

const ask = async (kind: 'call' | 'main', method: string, params: unknown) => {
  const requestId = nextId++
  deliver({ kind, requestId, method, params } as MainToPublisher)
  let result: CallResult<unknown> | undefined
  await vi.waitFor(() => {
    const m = sent.find((s) => s.kind === 'result' && s.requestId === requestId)
    expect(m).toBeDefined()
    result = (m as Extract<PublisherToMain, { kind: 'result' }>).result
  })
  return result!
}

beforeAll(async () => {
  Object.assign(process.env, {
    REEL_MOCK_META: '1',
    REEL_PUBLISHER_NO_SCHEDULER: '1',
    REEL_PUBLISHER_WORKSPACE: root,
    REEL_CHOSEN_WORKSPACE: root,
    REEL_FFMPEG: 'ffmpeg',
    REEL_FFPROBE: '/nowhere/ffprobe',
  })
  ;(process as unknown as { parentPort: unknown }).parentPort = {
    postMessage: (m: PublisherToMain) => sent.push(m),
    on: (_e: string, fn: (e: { data: MainToPublisher }) => void) => (deliver = (data) => fn({ data })),
  }
  await import('../../../electron/publisher/process.js')
})
afterAll(() => {
  chmodSync(tmp.dir, 0o755)
  tmp.cleanup()
})

describe('the publisher process', () => {
  it('a chosen workspace whose disk is missing: says why, makes no empty data, and tells when it lasts', async () => {
    expect(sent.some((m) => m.kind === 'ready')).toBe(true)
    expect(await ask('call', 'overview', {})).toMatchObject({
      ok: false,
      error: expect.stringContaining('disk'),
    })
    expect(existsSync(root)).toBe(false)
    await vi.waitFor(() => expect(sent.some((m) => m.kind === 'data-problem' && m.error)).toBe(true), {
      timeout: 15_000,
    })
  }, 20_000)

  it('opens by itself once the disk is there', async () => {
    mkdirSync(root, { recursive: true })
    await vi.waitFor(
      () => expect(sent.some((m) => m.kind === 'data-problem' && m.error === null)).toBe(true),
      { timeout: 25_000 },
    )
    expect(await ask('call', 'overview', {})).toMatchObject({ ok: true })
  }, 30_000)

  it('uses an ffmpeg chosen in the app without a restart', async () => {
    const health = async () => JSON.stringify(((await ask('call', 'health', {})) as { value: unknown }).value)
    const fake = join(tmp.dir, 'my-ffprobe')
    writeFileSync(fake, '#!/bin/sh\necho "ffprobe version 99-chosen"\n', { mode: 0o755 })
    expect(await health()).not.toContain('99-chosen')
    expect(await ask('main', 'setMediaTools', { ffmpeg: 'ffmpeg', ffprobe: fake })).toMatchObject({
      ok: true,
    })
    expect(await health()).toContain('99-chosen')
  })

  it('a folder that can’t be used is reported as an error, not taken for a move', async () => {
    const blocked = join(tmp.dir, 'a-file')
    writeFileSync(blocked, '')
    expect(await ask('main', 'setWorkspace', { root: blocked })).toMatchObject({ ok: false })
    expect(await ask('main', 'setWorkspace', { root })).toMatchObject({ ok: true })
    expect(await ask('call', 'overview', {})).toMatchObject({ ok: true })
    rmSync(blocked)
  })
})

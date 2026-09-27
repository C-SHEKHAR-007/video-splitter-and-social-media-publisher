import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { probe } from '../../electron/engine/probe'
import { createProxy, findProxy, needsProxy } from '../../electron/engine/proxy'
import { ensureFixtures, fixture, frameRaw, mse, streams } from './helpers'

let home: string
beforeAll(() => {
  ensureFixtures()
  home = mkdtempSync(join(tmpdir(), 'reel-proxy-'))
  process.env['REEL_HOME'] = home
})
afterAll(() => rmSync(home, { recursive: true, force: true }))

describe('preview copies', () => {
  it('are needed for HEVC and HDR, not for H.264 SDR', async () => {
    expect(needsProxy(await probe(fixture('phone_hevc.mp4')))).toBe(true)
    expect(needsProxy(await probe(fixture('hdr_hlg.mp4')))).toBe(true)
    expect(needsProxy(await probe(fixture('burned_1080p2997.mp4')))).toBe(false)
  })

  it('turn a rotated HEVC phone clip into a frame-aligned 540 px H.264 copy', async () => {
    const src = fixture('phone_hevc.mp4')
    const info = await probe(src)
    const progress: number[] = []
    const result = await createProxy(src, info, { onProgress: (p) => progress.push(p.fraction) })
    expect(result.ok, result.error).toBe(true)
    const v = streams(result.path!).find((s) => s.codec_type === 'video')!
    expect(v).toMatchObject({ width: 540, height: 960, nb_frames: String(info.frameCount) })
    expect(streams(result.path!).some((s) => s.codec_type === 'audio')).toBe(true)
    expect(progress.at(-1)).toBe(1)
    // Frame n of the copy is frame n of the source (compare downscaled grey frames).
    for (const n of [0, 90, 178]) {
      const copy = frameRaw(result.path!, n, { scale: [135, 240], gray: true })
      const best = [n - 1, n, n + 1]
        .filter((c) => c >= 0 && c < info.frameCount)
        .map((c) => ({ c, err: mse(copy, frameRaw(src, c, { scale: [135, 240], gray: true })) }))
        .sort((a, b) => a.err - b.err)[0]!
      expect(best.c, `frame ${n}`).toBe(n)
    }
    expect(await findProxy(src)).toBe(result.path)
  })

  it('reuse the cached copy', async () => {
    const src = fixture('phone_hevc.mp4')
    const started = Date.now()
    const again = await createProxy(src, await probe(src), {})
    expect(again.ok).toBe(true)
    expect(Date.now() - started).toBeLessThan(500)
  })

  it('tone-map HDR so the preview looks like the export', async () => {
    const src = fixture('hdr_hlg.mp4')
    const result = await createProxy(src, await probe(src), {})
    expect(result.ok, result.error).toBe(true)
    const v = streams(result.path!).find((s) => s.codec_type === 'video')!
    expect([v.width, v.height, v.color_space]).toEqual([960, 540, 'bt709'])
  })
})

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { levelToDb } from '@shared/audio'
import { analyseAudio } from '../../electron/engine/audioAnalysis'
import { probe } from '../../electron/engine/probe'
import { quietestNear, smooth } from '../../src/services/quietCuts'
import { ensureFixtures, fixture } from './helpers'

let home: string
beforeAll(() => {
  ensureFixtures()
  home = mkdtempSync(join(tmpdir(), 'reel-audio-'))
  process.env['REEL_HOME'] = home
})
afterAll(() => rmSync(home, { recursive: true, force: true }))

describe('audio analysis', () => {
  it('measures loudness 50 times a second and finds the real pauses', async () => {
    const path = fixture('pauses_30s.mp4')
    const progress: number[] = []
    const result = (await analyseAudio(path, await probe(path), (f) => progress.push(f)))!
    expect(result.perSecond).toBe(50)
    expect(result.levels.length).toBeGreaterThanOrEqual(1495)
    expect(result.levels.length).toBeLessThanOrEqual(1505)
    expect(levelToDb(result.levels[250]!)).toBeGreaterThan(-30) // tone at 5 s (ffmpeg's sine is 1/8 amplitude ≈ −21 dB RMS)
    expect(levelToDb(result.levels[625]!)).toBeLessThan(-60) // pause at 12.5 s
    expect(progress.at(-1)).toBe(1)

    const s = smooth(result.levels, 10)
    expect(quietestNear(s, 50, 10, 5)).toBeCloseTo(12.5, 0)
    expect(quietestNear(s, 50, 20, 5)).toBeCloseTo(21.75, 0)
  })

  it('caches the result and returns null for silent-track-less files', async () => {
    const path = fixture('pauses_30s.mp4')
    const started = Date.now()
    await analyseAudio(path, await probe(path))
    expect(Date.now() - started).toBeLessThan(300)
    const noAudio = fixture('noaudio_1080p30.mp4')
    expect(await analyseAudio(noAudio, await probe(noAudio))).toBeNull()
  })
})

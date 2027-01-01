import { describe, expect, it, vi } from 'vitest'
import { parseVersion } from '../../electron/engine/engineCheck'
import { countBefore, PacketReader, parsePackets } from '../../electron/engine/packets'
import { parseProbe } from '../../electron/engine/probe'
import { proxyArgs } from '../../electron/engine/proxy'
import { planJobs } from '@/services/planJobs'
import { projectWith, source } from './helpers'

describe('packet lists', () => {
  it('takes lines cut anywhere, sorts by display time and skips hidden frames', () => {
    const csv = '-0.5,0.1,90,KD_\n0.0,0.1,80,K__\n0.2,0.1,7,___\n0.1,0.1,6,___\n0.3,0.1,70,K_\n'
    const reader = new PacketReader()
    for (const c of csv) reader.push(c)
    const table = reader.finish()
    expect(table).toEqual(parsePackets(csv))
    expect([...table.pts]).toEqual([0, 0.1, 0.2, 0.3])
    expect(table.end).toBeCloseTo(0.4)
    expect(table.keys).toEqual([
      { pts: 0, sizes: [80, 7, 6] },
      { pts: 0.3, sizes: [70] },
    ])
    expect(countBefore(table.pts, 0.3)).toBe(3)
  })

  it('holds a 3-hour video (spreading it into Math.max overflowed the stack)', () => {
    const reader = new PacketReader()
    for (let i = 0; i < 324_000; i++)
      reader.push(`${(i / 30).toFixed(6)},0.033333,100,${i % 30 ? '__' : 'K_'}\n`)
    const table = reader.finish()
    const json = {
      streams: [{ codec_type: 'video', width: 64, height: 64, avg_frame_rate: '30/1', r_frame_rate: '30/1' }],
      format: {},
    }
    expect(parseProbe(json, 1, table)).toMatchObject({ frameCount: 324_000, isVfr: false })
  })
})

describe('the encoder an export uses', () => {
  it('falls back to the CPU when the saved one is not available here', async () => {
    vi.stubGlobal('window', {}) // the browser stand-in for the app, which offers libx264 only
    const { buildBatch, usableEncoder } = await import('@/services/exportService')
    vi.unstubAllGlobals()
    const p = projectWith(source(1920, 1080))
    p.export = { ...p.export, mode: 'copy', encoder: 'h264_nvenc' }
    const { batch } = await buildBatch(p, planJobs(p), { projectDir: '/p' })
    expect(batch.encoder).toBe('libx264')
    expect(usableEncoder('h264_nvenc', ['libx264'])).toBe('libx264')
    expect(usableEncoder('h264_nvenc', ['libx264', 'h264_nvenc'])).toBe('h264_nvenc')
  })
})

describe('older ffmpeg', () => {
  it('reads version numbers of release, distribution and git builds', () => {
    expect(parseVersion('ffmpeg version 4.4.2-0ubuntu0.22.04.1 Copyright')).toEqual([4, 4])
    expect(parseVersion('ffmpeg version n7.1 Copyright')).toEqual([7, 1])
    expect(parseVersion('ffmpeg version N-118-gabc Copyright')).toBeNull()
  })
  it('uses -vsync where -fps_mode does not exist yet (before 5.1)', () => {
    const info = { hdr: null, hasAudio: false }
    expect(proxyArgs('/a', info, '/b', true).join(' ')).toContain('-vsync passthrough')
    expect(proxyArgs('/a', info, '/b').join(' ')).toContain('-fps_mode passthrough')
  })
})

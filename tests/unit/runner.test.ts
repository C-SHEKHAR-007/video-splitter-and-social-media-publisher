import { describe, expect, it } from 'vitest'
import { parseProgressChunk } from '../../electron/engine/runner'

describe('parseProgressChunk', () => {
  it('reads out_time_us as a fraction of the duration', () => {
    const chunk = 'frame=150\nout_time_us=5005000\nout_time_ms=5005000\nspeed=2.61x\nprogress=continue\n'
    expect(parseProgressChunk(chunk, 10.01)).toEqual({ fraction: 0.5, outTimeSec: 5.005, speed: 2.61 })
  })

  it('reports 1 at progress=end', () => {
    expect(parseProgressChunk('out_time_us=9990000\nprogress=end\n', 10.01)?.fraction).toBe(1)
  })

  it('clamps overshoot and ignores N/A values', () => {
    expect(parseProgressChunk('out_time_us=20000000\n', 10)?.fraction).toBe(1)
    expect(parseProgressChunk('out_time_us=N/A\nspeed=N/A\n', 10)).toBeNull()
  })

  it('returns null for chunks without timing', () => {
    expect(parseProgressChunk('bitrate=100kbits/s\n', 10)).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { spikeRange } from '@/components/Dev/spikeRange'

describe('spikeRange', () => {
  it('uses frames 300–599 for long videos', () => {
    expect(spikeRange(899)).toEqual({ start: 300, end: 600 })
  })

  it('uses the middle third for short videos', () => {
    expect(spikeRange(150)).toEqual({ start: 50, end: 100 })
  })

  it('always spans at least one frame', () => {
    expect(spikeRange(2)).toEqual({ start: 0, end: 1 })
  })
})

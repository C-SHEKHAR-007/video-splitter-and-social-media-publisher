import { describe, expect, it } from 'vitest'
import { clamp, even, fitScale } from '@/utils/math'

describe('fitScale', () => {
  it('is limited by height for a tall 9:16 stage in a wide area', () => {
    expect(fitScale(1000, 960, 1080, 1920)).toBe(0.5)
  })

  it('is limited by width in a narrow area', () => {
    expect(fitScale(540, 5000, 1080, 1920)).toBe(0.5)
  })

  it('keeps the 9:16 aspect ratio', () => {
    const s = fitScale(1234, 777, 1080, 1920)
    expect((1080 * s) / (1920 * s)).toBeCloseTo(9 / 16)
    expect(1920 * s).toBeLessThanOrEqual(777)
  })

  it('returns 0 for an empty area', () => {
    expect(fitScale(0, 500, 1080, 1920)).toBe(0)
  })
})

describe('even / clamp', () => {
  it('rounds to even integers', () => {
    expect(even(607.5)).toBe(608)
    expect(even(405.33)).toBe(406)
    expect(even(655)).toBe(656)
  })

  it('clamps', () => {
    expect(clamp(5, 0, 3)).toBe(3)
    expect(clamp(-1, 0, 3)).toBe(0)
  })
})

import { describe, expect, it } from 'vitest'
import { levelsFromSamples } from '../../electron/engine/audioAnalysis'
import { quietestNear, smooth } from '@/services/quietCuts'

function levels(pattern: [number, number][]): Uint8Array {
  // [seconds, level] runs at 50 buckets/s
  const out: number[] = []
  for (const [sec, level] of pattern) for (let i = 0; i < Math.round(sec * 50); i++) out.push(level)
  return Uint8Array.from(out)
}

describe('levelsFromSamples', () => {
  it('maps full-scale sine to about −3 dB and silence to 0', () => {
    const tone = Int16Array.from({ length: 80 }, (_, i) =>
      Math.round(32767 * Math.sin((2 * Math.PI * i) / 20)),
    )
    const [level] = levelsFromSamples(tone)
    expect((level! / 255) * 80 - 80).toBeCloseTo(-3, 0)
    expect(levelsFromSamples(new Int16Array(80))[0]).toBe(0)
  })
})

describe('quietestNear', () => {
  // 30 s of speech-level audio with a pause at 12–13 s and a shorter one at 21.5–22 s.
  const lv = smooth(
    levels([
      [12, 200],
      [1, 20],
      [8.5, 200],
      [0.5, 30],
      [8, 200],
    ]),
    10,
  )

  it('moves a 10 s cut to the middle of the pause within ±5 s', () => {
    expect(quietestNear(lv, 50, 10, 5)).toBeCloseTo(12.5, 0)
  })

  it('finds the shorter pause for a 20 s cut', () => {
    expect(quietestNear(lv, 50, 20, 5)).toBeCloseTo(21.75, 0)
  })

  it('keeps the target when there is no quieter moment in range', () => {
    const flat = smooth(levels([[30, 200]]), 10)
    expect(quietestNear(flat, 50, 15, 5)).toBe(15)
  })

  it('ignores small ripples (steady music or tone): only a real pause moves a cut', () => {
    // ±2 levels of noise, like AAC-encoded steady audio.
    const ripple = smooth(
      Uint8Array.from({ length: 1500 }, (_, i) => 200 + ((i * 7) % 5) - 2),
      10,
    )
    expect(quietestNear(ripple, 50, 10, 5)).toBe(10)
    // A dip of only ~3 dB isn't a pause either.
    const shallow = smooth(
      levels([
        [12, 200],
        [1, 190],
        [17, 200],
      ]),
      10,
    )
    expect(quietestNear(shallow, 50, 10, 5)).toBe(10)
  })

  it('with candidates (keyframes) picks the quietest candidate in range', () => {
    expect(quietestNear(lv, 50, 10, 5, [8, 12.4, 14])).toBe(12.4)
    expect(quietestNear(lv, 50, 10, 1, [30])).toBe(10) // none in range → unchanged
  })
})

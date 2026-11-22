import { describe, expect, it } from 'vitest'
import { effectiveLetterSpacing, familyInfo, hasDevanagari, hasJoinedScript } from '@/render/fontCatalog'

describe('scripts in text layers', () => {
  it('spots joined scripts, and drops letter spacing for them only', () => {
    expect(hasJoinedScript('किस्मत की आँख')).toBe(true)
    expect(hasJoinedScript('Part 7/49')).toBe(false)
    expect(effectiveLetterSpacing({ text: 'किस्मत Part 7', letterSpacing: 4 })).toBe(0)
    expect(effectiveLetterSpacing({ text: 'NEW EPISODE', letterSpacing: 4 })).toBe(4)
  })
  it('knows which bundled fonts have Hindi letters', () => {
    expect(hasDevanagari('आँख')).toBe(true)
    expect(familyInfo('Poppins')?.devanagari).toBe(true)
    expect(familyInfo('Noto Sans Devanagari')?.devanagari).toBe(true)
    expect(familyInfo('Anton')?.devanagari).toBeFalsy()
  })
})

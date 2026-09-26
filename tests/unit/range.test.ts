import { describe, expect, it } from 'vitest'
import { parseRange } from '../../electron/engine/range'

describe('parseRange', () => {
  it('returns null without a header', () => {
    expect(parseRange(null, 1000)).toBeNull()
  })

  it('parses open-ended ranges (what <video> sends)', () => {
    expect(parseRange('bytes=0-', 1000)).toEqual({ start: 0, end: 999 })
    expect(parseRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 })
  })

  it('parses closed ranges and clamps the end', () => {
    expect(parseRange('bytes=10-19', 1000)).toEqual({ start: 10, end: 19 })
    expect(parseRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 })
  })

  it('parses suffix ranges', () => {
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseRange('bytes=-5000', 1000)).toEqual({ start: 0, end: 999 })
  })

  it('rejects unsatisfiable or malformed ranges', () => {
    expect(parseRange('bytes=1000-', 1000)).toBe('invalid')
    expect(parseRange('bytes=20-10', 1000)).toBe('invalid')
    expect(parseRange('bytes=-', 1000)).toBe('invalid')
    expect(parseRange('bytes=-0', 1000)).toBe('invalid')
    expect(parseRange('items=0-1', 1000)).toBe('invalid')
    expect(parseRange('bytes=0-1,5-6', 1000)).toBe('invalid')
  })
})

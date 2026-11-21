import { describe, expect, it } from 'vitest'
import { sameClock } from '../../../electron/publisher/app/views.js'

describe('two clocks', () => {
  const winter = new Date('2026-11-21T12:00:00Z')
  it('treats different names for the same clock as one', () => {
    expect(sameClock('Asia/Kolkata', 'Asia/Calcutta', winter)).toBe(true)
    expect(sameClock('Asia/Kolkata', 'Asia/Kolkata', winter)).toBe(true)
  })
  it('tells different clocks apart, including ones that only differ in summer', () => {
    expect(sameClock('Asia/Kolkata', 'Asia/Dubai', winter)).toBe(false)
    // Both UTC+0 in November, but London moves to UTC+1 in summer.
    expect(sameClock('Europe/London', 'Africa/Abidjan', winter)).toBe(false)
  })
})

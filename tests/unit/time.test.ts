import { describe, expect, it } from 'vitest'
import {
  formatClock,
  formatDuration,
  formatTimecode,
  frameSeekTime,
  frameToSeconds,
  secondsToFrame,
} from '@/utils/time'

const ntsc = { num: 30000, den: 1001 }
const pal = { num: 25, den: 1 }

describe('frame <-> seconds', () => {
  it('converts exactly for integer fps', () => {
    expect(frameToSeconds(50, pal)).toBe(2)
    expect(secondsToFrame(2, pal)).toBe(50)
  })

  it('round-trips every frame at 29.97 fps', () => {
    for (let f = 0; f < 30_000; f += 7) expect(secondsToFrame(frameToSeconds(f, ntsc), ntsc)).toBe(f)
  })

  it('maps mid-frame times to the frame that is showing', () => {
    expect(secondsToFrame(frameToSeconds(300, ntsc) + 0.02, ntsc)).toBe(300)
    expect(secondsToFrame(frameToSeconds(301, ntsc) - 0.001, ntsc)).toBe(300)
  })

  it('never returns a negative frame', () => {
    expect(secondsToFrame(-1, pal)).toBe(0)
  })

  it('seeks to the middle of a frame', () => {
    const t = frameSeekTime(300, ntsc)
    expect(secondsToFrame(t, ntsc)).toBe(300)
    expect(t).toBeCloseTo((300.5 * 1001) / 30000, 9)
  })
})

describe('formatting', () => {
  it('formats timecodes as HH:MM:SS.mmm', () => {
    expect(formatTimecode(0)).toBe('00:00:00.000')
    expect(formatTimecode(271.12)).toBe('00:04:31.120')
    expect(formatTimecode(3723.0456)).toBe('01:02:03.046')
    expect(formatTimecode(-5)).toBe('00:00:00.000')
  })

  it('carries milliseconds that round up to a full second', () => {
    expect(formatTimecode(59.9996)).toBe('00:01:00.000')
  })

  it('formats clocks compactly', () => {
    expect(formatClock(150)).toBe('2:30')
    expect(formatClock(942)).toBe('15:42')
    expect(formatClock(3725)).toBe('1:02:05')
  })

  it('formats durations for part cards', () => {
    expect(formatDuration(45)).toBe('45s')
    expect(formatDuration(150)).toBe('2m 30s')
    expect(formatDuration(165)).toBe('2m 45s')
    expect(formatDuration(3720)).toBe('1h 02m')
  })
})

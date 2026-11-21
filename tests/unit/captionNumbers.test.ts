import { describe, expect, it } from 'vitest'
import {
  hasNumberTokens,
  impliedTotal,
  numberCaptions,
  partFromFilename,
  type NumberedVideo,
} from '@shared/captionNumbers'

const video = (id: number, filename: string, over: Partial<NumberedVideo> = {}): NumberedVideo => ({
  id,
  filename,
  scheduledAt: null,
  source: null,
  ...over,
})

describe('numbered captions', () => {
  it('reads the part number from a file name', () => {
    expect(partFromFilename('🍳Time‑Travel Chef Builds Her Poor Family’s Fortune_part_06 (2).mp4')).toBe(6)
    expect(partFromFilename('Episode 12.mp4')).toBe(12)
    expect(partFromFilename('show-ep03-final.mp4')).toBe(3)
    expect(partFromFilename('clip-03.mp4')).toBe(3)
    expect(partFromFilename('Part 7 of 49.mp4')).toBe(7)
    expect(partFromFilename('Recipe 3 part 4.mp4')).toBe(4)
    expect(partFromFilename('S1 E05.mp4')).toBe(5)
    expect(partFromFilename('intro.mp4')).toBeNull()
  })

  it('knows when a caption has numbers to fill in', () => {
    expect(hasNumberTokens('Episode {n} 🔥')).toBe(true)
    expect(hasNumberTokens('Part {part}/{total}')).toBe(true)
    expect(hasNumberTokens('Same for all')).toBe(false)
  })

  it('counts 1, 2, 3… in file-name order (part_2 before part_10), from any start', () => {
    const videos = [video(1, 'x_part_10.mp4'), video(2, 'x_part_2.mp4'), video(3, 'x_part_1.mp4')]
    const byName = numberCaptions('Episode {n}', videos, { order: 'name', start: 1 })
    expect([byName.get(3), byName.get(2), byName.get(1)]).toEqual(['Episode 1', 'Episode 2', 'Episode 3'])
    const from28 = numberCaptions('Episode {n}', videos, { order: 'name', start: 28 })
    expect(from28.get(1)).toBe('Episode 30')
  })

  it('counts in posting order when asked, unscheduled last', () => {
    const videos = [
      video(1, 'a.mp4', { scheduledAt: '2026-11-23T09:00:00.000Z' }),
      video(2, 'b.mp4', { scheduledAt: '2026-11-22T09:00:00.000Z' }),
      video(3, 'c.mp4'),
    ]
    const r = numberCaptions('#{n}', videos, { order: 'time', start: 1 })
    expect([r.get(2), r.get(1), r.get(3)]).toEqual(['#1', '#2', '#3'])
  })

  it('{part} and {total} come from the export, else the names, else the count', () => {
    const exported = [video(1, 'p.mp4', { source: { part: 4, total: 49 } })]
    expect(numberCaptions('Part {part}/{total}', exported, { order: 'name', start: 1 }).get(1)).toBe(
      'Part 4/49',
    )
    const named = [video(1, 'Chef_part_27 (2).mp4'), video(2, 'Chef_part_03.mp4')]
    expect(impliedTotal(named)).toBe(27)
    expect(numberCaptions('Part {part}/{total}', named, { order: 'name', start: 1 }).get(2)).toBe('Part 3/27')
    expect(numberCaptions('Part {part}/{total}', named, { order: 'name', start: 1, total: 49 }).get(1)).toBe(
      'Part 27/49',
    )
    // No number in the name: {part} falls back to the count.
    expect(numberCaptions('{part}', [video(9, 'intro.mp4')], { order: 'name', start: 5 }).get(9)).toBe('5')
  })
})

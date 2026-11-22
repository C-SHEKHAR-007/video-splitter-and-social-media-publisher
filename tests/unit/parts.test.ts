import { describe, expect, it } from 'vitest'
import {
  autoSplitFrames,
  equalSplitFrames,
  keepWithinMax,
  partsForMaxLength,
  checkSplit,
  computeParts,
  includedCount,
  minPartFrames,
  partAt,
  partIndexAt,
  remapMeta,
  splitDragRange,
} from '@/services/parts'

const fps30 = { num: 30, den: 1 }
const ntsc = { num: 30000, den: 1001 }

describe('computeParts', () => {
  it('turns the base.md §9 splits into 4 parts (02:30, 05:15, 08:42 at 30 fps)', () => {
    const splits = [150 * 30, 315 * 30, 522 * 30]
    const parts = computeParts(splits, 600 * 30, fps30, {})
    expect(parts.map((p) => [p.name, p.start, p.end])).toEqual([
      ['Part 1', 0, 150],
      ['Part 2', 150, 315],
      ['Part 3', 315, 522],
      ['Part 4', 522, 600],
    ])
    expect(parts.map((p) => p.duration)).toEqual([150, 165, 207, 78])
  })

  it('makes one part when there are no splits', () => {
    const parts = computeParts([], 899, ntsc, {})
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({ startFrame: 0, endFrame: 899, exportNumber: 1 })
    expect(parts[0]!.end).toBeCloseTo(29.9963, 3)
  })

  it('numbers only included parts: excluding part 2 of 4 gives 1/3, 2/3, 3/3 (fix P2)', () => {
    const parts = computeParts([100, 200, 300], 400, fps30, { '100': { excluded: true } })
    expect(parts.map((p) => p.exportNumber)).toEqual([1, null, 2, 3])
    expect(includedCount(parts)).toBe(3)
  })

  it('uses custom names', () => {
    expect(computeParts([100], 200, fps30, { '100': { name: 'Finale' } })[1]!.name).toBe('Finale')
    expect(computeParts([100], 200, fps30, { '100': { name: '  ' } })[1]!.name).toBe('Part 2')
  })
})

describe('part lookup', () => {
  const parts = computeParts([100, 200], 300, fps30, {})
  it('finds the part containing a frame', () => {
    expect(partAt(parts, 0)!.index).toBe(0)
    expect(partAt(parts, 99)!.index).toBe(0)
    expect(partAt(parts, 100)!.index).toBe(1)
    expect(partAt(parts, 299)!.index).toBe(2)
    expect(partAt(parts, 300)!.index).toBe(2)
  })

  it('computes the part index from splits alone', () => {
    expect([0, 99, 100, 199, 200, 299].map((f) => partIndexAt([100, 200], f))).toEqual([0, 0, 1, 1, 2, 2])
  })
})

describe('split constraints', () => {
  const min = minPartFrames(fps30) // 30

  it('min part length is 1 s in frames', () => {
    expect(min).toBe(30)
    expect(minPartFrames(ntsc)).toBe(30)
    expect(minPartFrames({ num: 1, den: 2 })).toBe(1)
  })

  it('rejects splits too close to the ends or each other', () => {
    expect(checkSplit([], 150, 300, min).ok).toBe(true)
    expect(checkSplit([], 29, 300, min).ok).toBe(false)
    expect(checkSplit([], 271, 300, min).ok).toBe(false)
    expect(checkSplit([150], 170, 300, min).ok).toBe(false)
    expect(checkSplit([150], 150, 300, min)).toEqual({ ok: false, reason: 'There is already a split here' })
    expect(checkSplit([150], 180, 300, min).ok).toBe(true)
  })

  it('ignores the split being moved', () => {
    expect(checkSplit([150], 160, 300, min, 150).ok).toBe(true)
  })

  it('clamps drags between neighbours', () => {
    expect(splitDragRange([100, 200, 300], 200, 400, min)).toEqual([130, 270])
    expect(splitDragRange([100], 100, 400, min)).toEqual([30, 370])
  })
})

describe('autoSplitFrames', () => {
  it('splits every 90 s at 29.97 fps on exact frames', () => {
    const frameCount = Math.floor(15 * 60 * (30000 / 1001)) // 15 min
    const splits = autoSplitFrames(frameCount, ntsc, 90, 30)
    expect(splits).toHaveLength(9)
    expect(splits[0]).toBe(2697) // round(90 × 29.97)
    expect(splits.every(Number.isInteger)).toBe(true)
  })

  it('merges a too-short final remainder', () => {
    // 100.5 s at 30 fps, every 50 s → splits at 1500 and 3000; the last 15 frames are < 1 s.
    expect(autoSplitFrames(3015, fps30, 50, 30)).toEqual([1500])
    expect(autoSplitFrames(3060, fps30, 50, 30)).toEqual([1500, 3000])
  })

  it('returns nothing for a video shorter than the interval', () => {
    expect(autoSplitFrames(900, fps30, 90, 30)).toEqual([])
  })
})

describe('remapMeta', () => {
  it('moves metadata with a dragged split', () => {
    expect(remapMeta({ '100': { name: 'B' } }, [120], { from: 100, to: 120 })).toEqual({
      '120': { name: 'B' },
    })
  })

  it('drops metadata for parts that no longer exist, and empty entries', () => {
    expect(remapMeta({ '0': { name: 'A' }, '100': { excluded: true }, '200': {} }, [200])).toEqual({
      '0': { name: 'A' },
    })
  })
})

describe('equal parts and a maximum length', () => {
  it('cuts into N equal parts', () => {
    expect(equalSplitFrames(900, 3)).toEqual([300, 600])
    expect(equalSplitFrames(1000, 3)).toEqual([333, 667])
    expect(equalSplitFrames(900, 1)).toEqual([])
  })

  it('finds the fewest equal parts each at most N seconds', () => {
    const fps = { num: 30, den: 1 }
    // 81 minutes in parts of at most 3 minutes: 27 parts of exactly 3 minutes.
    expect(partsForMaxLength(81 * 60 * 30, fps, 180)).toBe(27)
    // A little over: one more part, all shorter than 3 minutes.
    expect(partsForMaxLength(81 * 60 * 30 + 30, fps, 180)).toBe(28)
    expect(partsForMaxLength(100 * 30, fps, 180)).toBe(1)
  })

  it('puts back a cut whose move to a pause would make a part too long', () => {
    // Planned cuts at 100 and 200 of 300 frames, at most 110 frames each; one cut moved to 115.
    expect(keepWithinMax([100, 200], [115, 195], 300, 110)).toEqual([100, 195])
    expect(keepWithinMax([100, 200], [105, 195], 300, 110)).toEqual([105, 195])
  })
})

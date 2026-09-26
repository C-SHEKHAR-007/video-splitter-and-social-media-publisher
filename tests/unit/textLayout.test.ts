import { describe, expect, it } from 'vitest'
import { layoutText, wrapParagraph, type Measure } from '@/render/textLayout'

// Monospace stand-in: each grapheme is 0.5em wide.
const measure: Measure = (text, fontSize) => ({
  width:
    Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)).length *
    fontSize *
    0.5,
  ascent: fontSize * 0.8,
  descent: fontSize * 0.2,
})

describe('wrapParagraph', () => {
  it('wraps greedily on spaces', () => {
    // 10px font → 5px per char; 50px fits 10 chars.
    const lines = wrapParagraph('hello world again', 50, 10, measure).map((l) => l.text)
    expect(lines).toEqual(['hello', 'world', 'again'])
    expect(wrapParagraph('ab cd ef', 50, 10, measure).map((l) => l.text)).toEqual(['ab cd ef'])
  })

  it('breaks words longer than the line between graphemes', () => {
    expect(wrapParagraph('abcdefghijklmno', 50, 10, measure).map((l) => l.text)).toEqual([
      'abcdefghij',
      'klmno',
    ])
  })

  it('never splits an emoji or a Devanagari conjunct', () => {
    const lines = wrapParagraph('👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧', 10, 10, measure).map((l) => l.text)
    expect(lines).toEqual(['👨‍👩‍👧👨‍👩‍👧', '👨‍👩‍👧'])
    const hindi = wrapParagraph('क्षक्षक्ष', 10, 10, measure).map((l) => l.text)
    expect(hindi.join('')).toBe('क्षक्षक्ष')
    for (const line of hindi) expect(line.startsWith('्')).toBe(false)
  })
})

describe('layoutText', () => {
  const base = {
    text: 'Part 1/10',
    fontSize: 40,
    lineHeight: 1.2,
    maxWidth: 400,
    maxHeight: 100,
    autoFit: false,
  }

  it('keeps explicit newlines', () => {
    const r = layoutText({ ...base, text: 'A\nB\nC', maxHeight: 1000 }, measure)
    expect(r.lines.map((l) => l.text)).toEqual(['A', 'B', 'C'])
    expect(r.blockHeight).toBeCloseTo(3 * 48)
    expect(r.overflow).toBe(false)
  })

  it('reports overflow when text is too tall and auto-fit is off', () => {
    const r = layoutText({ ...base, text: 'A\nB\nC', maxHeight: 100 }, measure)
    expect(r.overflow).toBe(true)
    expect(r.fontSize).toBe(40)
  })

  it('auto-fit shrinks to the largest integer size that fits', () => {
    const r = layoutText({ ...base, text: 'A\nB\nC', maxHeight: 100, autoFit: true }, measure)
    expect(r.overflow).toBe(false)
    expect(r.fontSize).toBe(27) // 3 × 27 × 1.2 = 97.2 ≤ 100; 28 → 100.8
    expect(r.fitRatio).toBeCloseTo(27 / 40)
  })

  it('auto-fit re-wraps as it shrinks', () => {
    const r = layoutText(
      { ...base, text: 'NEW EPISODE TONIGHT', maxWidth: 200, maxHeight: 50, autoFit: true },
      measure,
    )
    expect(r.overflow).toBe(false)
    expect(r.lines.every((l) => l.width <= 200)).toBe(true)
    expect(r.blockHeight).toBeLessThanOrEqual(50)
  })

  it('does not grow text that already fits', () => {
    expect(layoutText({ ...base, autoFit: true }, measure).fontSize).toBe(40)
  })
})

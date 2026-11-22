import { describe, expect, it } from 'vitest'
import { formatFilename, uniqueFilenames } from '@/services/filename'

const ctx = { name: 'Drama', n: 3, total: 10, part: 'Part 3' }

describe('formatFilename', () => {
  it('applies the default pattern', () => {
    expect(formatFilename('{name}_part_{n:02}', ctx)).toBe('Drama_part_03.mp4')
  })

  it('supports every token and padding', () => {
    expect(formatFilename('{name} {n}of{total} - {part}', ctx)).toBe('Drama 3of10 - Part 3.mp4')
    expect(formatFilename('ep{n:3}', ctx)).toBe('ep003.mp4')
  })

  it('removes unsafe characters, including path separators', () => {
    expect(formatFilename('{name}', { ...ctx, name: '../etc/pass:wd*?' })).toBe('_etc_pass_wd__.mp4')
    expect(formatFilename('a\\b<c>|d', ctx)).toBe('a_b_c__d.mp4')
  })

  it('never produces a hidden or empty name', () => {
    expect(formatFilename('...', ctx)).toBe('part.mp4')
    expect(formatFilename('{name}', { ...ctx, name: '' })).toBe('part.mp4')
  })

  it('does not double the extension', () => {
    expect(formatFilename('{name}.mp4', ctx)).toBe('Drama.mp4')
  })

  it('keeps Unicode names', () => {
    expect(formatFilename('{name}_{n}', { ...ctx, name: 'नया एपिसोड 🔥' })).toBe('नया एपिसोड 🔥_3.mp4')
  })
})

describe('uniqueFilenames', () => {
  it('suffixes duplicates case-insensitively', () => {
    expect(uniqueFilenames(['a.mp4', 'A.mp4', 'b.mp4', 'a.mp4'])).toEqual([
      'a.mp4',
      'A (2).mp4',
      'b.mp4',
      'a (3).mp4',
    ])
  })

  it('long names stay within what the file system and main accept; no hidden names', () => {
    const name = formatFilename('{name}_part_{n:02}', {
      name: 'अ'.repeat(120) + ' story',
      n: 3,
      total: 9,
      part: 'Part 3',
    })
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(255 - ' (99)'.length)
    expect(formatFilename('{name}', { name: '... .x', n: 1, total: 1, part: '' })).toBe('x.mp4')
  })
})

import { describe, expect, it } from 'vitest'
import { hasTokens, resolveTokens } from '@/render/tokens'

const ctx = { part: 3, total: 10, name: 'Drama', start: 150, end: 315 }

describe('resolveTokens', () => {
  it('replaces every token', () => {
    expect(resolveTokens('{name} · Part {part}/{total}', ctx)).toBe('Drama · Part 3/10')
    expect(resolveTokens('{start}–{end}', ctx)).toBe('2:30–5:15')
  })

  it('zero-pads numbers', () => {
    expect(resolveTokens('EP{part:02}', ctx)).toBe('EP03')
    expect(resolveTokens('{total:3}', ctx)).toBe('010')
  })

  it('leaves unknown braces and plain text alone', () => {
    expect(resolveTokens('{foo} {PART} {part', ctx)).toBe('{foo} {PART} {part')
    expect(resolveTokens('🔥 नमस्ते', ctx)).toBe('🔥 नमस्ते')
  })

  it('detects tokens without breaking later matches', () => {
    expect(hasTokens('Part {part}')).toBe(true)
    expect(hasTokens('Part {part}')).toBe(true)
    expect(hasTokens('plain')).toBe(false)
  })
})

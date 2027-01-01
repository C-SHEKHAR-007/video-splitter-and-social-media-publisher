import { describe, expect, it } from 'vitest'
import { createTextLayer } from '@/models/layerFactory'
import { layoutTextLayer, shownSpacing } from '@/render/overlayRenderer'
import { effectiveLetterSpacing, familyInfo, hasDevanagari, hasJoinedScript } from '@/render/fontCatalog'

describe('scripts in text layers', () => {
  it('spots joined scripts, and drops letter spacing for them only', () => {
    expect(hasJoinedScript('किस्मत की आँख')).toBe(true)
    expect(hasJoinedScript('Part 7/49')).toBe(false)
    expect(effectiveLetterSpacing({ text: 'किस्मत Part 7', letterSpacing: 4 })).toBe(0)
    expect(effectiveLetterSpacing({ text: 'NEW EPISODE', letterSpacing: 4 })).toBe(4)
  })
  it('judges the text as shown: a Hindi {name} keeps its letters joined', () => {
    const layer = createTextLayer({ width: 1080, height: 1920 }, null, { text: '{name}', letterSpacing: 8 })
    const tokens = (name: string) => ({ part: 1, total: 2, name, start: 0, end: 9 })
    expect(shownSpacing(layer, tokens('कहानी'))).toBe(0)
    expect(shownSpacing(layer, tokens('Story'))).toBe(8)
    // Measured with the same spacing it is drawn with.
    const ctx = {
      font: '',
      letterSpacing: '',
      measureText: () => ({ width: 10, fontBoundingBoxAscent: 8, fontBoundingBoxDescent: 2 }),
    }
    layoutTextLayer(ctx as unknown as OffscreenCanvasRenderingContext2D, layer, tokens('कहानी'))
    expect(ctx.letterSpacing).toBe('0px')
  })
  it('knows which bundled fonts have Hindi letters', () => {
    expect(hasDevanagari('आँख')).toBe(true)
    expect(familyInfo('Poppins')?.devanagari).toBe(true)
    expect(familyInfo('Noto Sans Devanagari')?.devanagari).toBe(true)
    expect(familyInfo('Anton')?.devanagari).toBeFalsy()
  })
})

import type { TextLayer } from '@/models/layer'

export interface FontFamily {
  family: string
  weights: TextLayer['fontWeight'][]
  italic: boolean
}

/** Bundled offline via @fontsource (PLAN §2). Only these may be used, so every machine renders the same. */
export const FONT_FAMILIES: FontFamily[] = [
  { family: 'Poppins', weights: [400, 500, 600, 700, 800, 900], italic: true },
  { family: 'Inter', weights: [400, 500, 600, 700, 800, 900], italic: true },
  { family: 'Montserrat', weights: [400, 500, 600, 700, 800, 900], italic: true },
  { family: 'Noto Sans', weights: [400, 500, 600, 700, 800, 900], italic: true },
  { family: 'Noto Sans Devanagari', weights: [400, 500, 600, 700, 800, 900], italic: false },
  { family: 'Anton', weights: [400], italic: false },
  { family: 'Bebas Neue', weights: [400], italic: false },
]

/** Scripts and emoji the chosen family may lack fall back to bundled fonts, never system ones. */
export const EMOJI_FAMILY = 'Reel Emoji'
const FALLBACKS = `"Noto Sans", "Noto Sans Devanagari", "${EMOJI_FAMILY}"`

export function cssFont(
  style: Pick<TextLayer, 'fontFamily' | 'fontWeight' | 'italic'>,
  sizePx: number,
): string {
  return `${style.italic ? 'italic ' : ''}${style.fontWeight} ${sizePx}px "${style.fontFamily}", ${FALLBACKS}`
}

export function familyInfo(family: string): FontFamily | undefined {
  return FONT_FAMILIES.find((f) => f.family === family)
}

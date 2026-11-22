import type { TextLayer } from '@/models/layer'

export interface FontFamily {
  family: string
  weights: TextLayer['fontWeight'][]
  italic: boolean
  /** It has Hindi (Devanagari) letters of its own; otherwise they show in Noto Sans Devanagari. */
  devanagari?: boolean
}

/** Bundled offline via @fontsource (PLAN §2). Only these may be used, so every machine renders the same. */
export const FONT_FAMILIES: FontFamily[] = [
  { family: 'Poppins', weights: [400, 500, 600, 700, 800, 900], italic: true, devanagari: true },
  { family: 'Inter', weights: [400, 500, 600, 700, 800, 900], italic: true },
  { family: 'Montserrat', weights: [400, 500, 600, 700, 800, 900], italic: true },
  { family: 'Noto Sans', weights: [400, 500, 600, 700, 800, 900], italic: true },
  {
    family: 'Noto Sans Devanagari',
    weights: [400, 500, 600, 700, 800, 900],
    italic: false,
    devanagari: true,
  },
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

/** Scripts whose letters join (Devanagari's top line, Arabic): spacing them apart breaks the words. */
const JOINED_SCRIPT = /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Arabic}]/u

export function hasJoinedScript(text: string): boolean {
  return JOINED_SCRIPT.test(text)
}

export function hasDevanagari(text: string): boolean {
  return /\p{Script=Devanagari}/u.test(text)
}

/** The letter spacing a text layer draws with: none for joined scripts. */
export function effectiveLetterSpacing(layer: Pick<TextLayer, 'letterSpacing' | 'text'>): number {
  return hasJoinedScript(layer.text) ? 0 : layer.letterSpacing
}

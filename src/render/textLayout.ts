/** Pure text layout (PLAN §6). The caller supplies measurement, so the same code runs in tests and canvas. */

export interface Metrics {
  width: number
  ascent: number
  descent: number
}

export type Measure = (text: string, fontSize: number) => Metrics

export interface TextBoxInput {
  text: string
  fontSize: number
  lineHeight: number // multiple of font size
  /** Width/height available for text (layer box minus padding). */
  maxWidth: number
  maxHeight: number
  autoFit: boolean
  minFontSize?: number
}

export interface LaidOutLine {
  text: string
  width: number
}

export interface TextLayoutResult {
  lines: LaidOutLine[]
  fontSize: number
  lineHeightPx: number
  blockHeight: number
  ascent: number
  descent: number
  /** Text does not fit the box, even after auto-fit. */
  overflow: boolean
  /** fontSize / requested fontSize (1 unless auto-fit shrank it). */
  fitRatio: number
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const graphemes = (s: string) => Array.from(segmenter.segment(s), (g) => g.segment)

/** Greedy word wrap; words wider than the line are broken between graphemes (keeps emoji/conjuncts whole). */
export function wrapParagraph(
  paragraph: string,
  maxWidth: number,
  fontSize: number,
  measure: Measure,
): LaidOutLine[] {
  const words = paragraph.split(/ +/)
  const lines: LaidOutLine[] = []
  let current = ''

  const push = (text: string) => lines.push({ text, width: measure(text, fontSize).width })

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (measure(candidate, fontSize).width <= maxWidth || candidate === '') {
      current = candidate
      continue
    }
    if (current) push(current)
    if (measure(word, fontSize).width <= maxWidth) {
      current = word
      continue
    }
    // Break an over-long word.
    let piece = ''
    for (const g of graphemes(word)) {
      if (piece && measure(piece + g, fontSize).width > maxWidth) {
        push(piece)
        piece = g
      } else piece += g
    }
    current = piece
  }
  push(current)
  return lines
}

function layoutAt(input: TextBoxInput, fontSize: number, measure: Measure) {
  const lines = input.text.split('\n').flatMap((p) => wrapParagraph(p, input.maxWidth, fontSize, measure))
  const lineHeightPx = fontSize * input.lineHeight
  const { ascent, descent } = measure('Hg', fontSize)
  const blockHeight = lines.length * lineHeightPx
  const fits = blockHeight <= input.maxHeight + 0.5 && lines.every((l) => l.width <= input.maxWidth + 0.5)
  return { lines, lineHeightPx, blockHeight, ascent, descent, fits }
}

export function layoutText(input: TextBoxInput, measure: Measure): TextLayoutResult {
  let size = input.fontSize
  let result = layoutAt(input, size, measure)

  if (input.autoFit && !result.fits) {
    // Largest integer size that fits.
    let lo = Math.max(1, input.minFontSize ?? 8)
    let hi = Math.floor(input.fontSize)
    let best = lo
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (layoutAt(input, mid, measure).fits) {
        best = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    size = best
    result = layoutAt(input, size, measure)
  }

  return {
    lines: result.lines,
    fontSize: size,
    lineHeightPx: result.lineHeightPx,
    blockHeight: result.blockHeight,
    ascent: result.ascent,
    descent: result.descent,
    overflow: !result.fits,
    fitRatio: size / input.fontSize,
  }
}

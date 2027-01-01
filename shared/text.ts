/** Cuts a string to at most maxBytes of UTF-8 without splitting a character, emoji or Devanagari cluster. */
export function truncateBytes(s: string, maxBytes: number): string {
  const enc = new TextEncoder()
  if (enc.encode(s).length <= maxBytes) return s
  let out = ''
  let bytes = 0
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)) {
    const n = enc.encode(segment).length
    if (bytes + n > maxBytes) break
    out += segment
    bytes += n
  }
  return out
}

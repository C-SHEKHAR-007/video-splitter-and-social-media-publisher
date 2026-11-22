export interface FilenameContext {
  name: string
  /** Export number (1-based, included parts only). */
  n: number
  total: number
  /** The part's own name, e.g. "Part 3" or a custom one. */
  part: string
}

const TOKEN = /\{(name|n|total|part)(?::(\d{1,2}))?\}/g

/** Characters that are unsafe in file names on Linux, Windows or macOS. */
// eslint-disable-next-line no-control-regex -- control characters are stripped on purpose
const UNSAFE = /[/\\:*?"<>|\u0000-\u001f]/g

/** Linux allows 255 bytes per name; keep room for " (NN)" and ".mp4". */
export const MAX_STEM_BYTES = 230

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

function sanitize(s: string): string {
  // Leading dots and spaces go last too: "... .x" must not become a hidden ".x".
  return truncateBytes(s.replace(UNSAFE, '_').replace(/\s+/g, ' ').trim(), MAX_STEM_BYTES)
    .trim()
    .replace(/^[.\s]+/, '')
}

/** "{name}_part_{n:02}" → "Drama_part_03.mp4" (PLAN §5). */
export function formatFilename(pattern: string, ctx: FilenameContext): string {
  const stem = pattern.replace(TOKEN, (_m, key: keyof FilenameContext, width?: string) => {
    const value = ctx[key]
    return typeof value === 'number' && width ? String(value).padStart(Number(width), '0') : String(value)
  })
  const safe = sanitize(stem.replace(/\.mp4$/i, ''))
  return `${safe || 'part'}.mp4`
}

/** Guarantees unique names (case-insensitive) by suffixing " (2)", " (3)"…, skipping any already taken. */
export function uniqueFilenames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((name) => {
    let candidate = name
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = name.replace(/\.mp4$/, ` (${n}).mp4`)
    used.add(candidate.toLowerCase())
    return candidate
  })
}

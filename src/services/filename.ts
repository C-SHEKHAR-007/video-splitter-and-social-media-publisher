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

function sanitize(s: string): string {
  return s.replace(UNSAFE, '_').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 180)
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

/** Guarantees unique names by suffixing " (2)", " (3)"… in order. */
export function uniqueFilenames(names: string[]): string[] {
  const seen = new Map<string, number>()
  return names.map((name) => {
    const key = name.toLowerCase()
    const count = seen.get(key) ?? 0
    seen.set(key, count + 1)
    return count === 0 ? name : name.replace(/\.mp4$/, ` (${count + 1}).mp4`)
  })
}

/*
 * Numbered captions for many videos at once ("Episode {n}", "Part {part}/{total}"): one caption
 * typed once, a different number filled in for each video.
 *   {n}      1, 2, 3… in the chosen order, from the chosen start
 *   {part}   the part number Reel Studio exported it as, else the one in its file name, else {n}
 *   {total}  how many parts (the export's count, else the highest part number, else how many videos)
 */

export const CAPTION_NUMBER_TOKENS = ['{n}', '{part}', '{total}'] as const

export type NumberingOrder = 'name' | 'time'

export interface NumberedVideo {
  id: number
  filename: string
  scheduledAt: string | null
  source: { part: number; total: number } | null
}

export function hasNumberTokens(text: string): boolean {
  return /\{(n|part|total)\}/.test(text)
}

/** Tokens filled per video: the numbers, and {name} / {label} (series name, part label). */
export function hasVideoTokens(text: string): boolean {
  return /\{(n|part|total|name|label)\}/.test(text)
}

/**
 * The part number in a file name: the number after "part", "ep", "episode" (or a lone "p"/"e"),
 * else the last number, ignoring a trailing "(2)" that file managers add to copies.
 * "Chef_part_06 (2).mp4" → 6, "Episode 12.mp4" → 12, "clip-03.mp4" → 3, "intro.mp4" → null.
 */
export function partFromFilename(filename: string): number | null {
  const base = filename.replace(/\.[^.]+$/, '').replace(/\s*\(\d+\)\s*$/, '')
  const named =
    /(?:part|episode|ep)[\s_\-.#:]*0*(\d{1,4})(?!\d)/i.exec(base) ??
    /(?:^|[^a-z])[pe][\s_\-.#:]*0*(\d{1,4})(?!\d)/i.exec(base)
  if (named) return Number(named[1])
  const numbers = base.match(/\d{1,4}(?!\d)/g)
  return numbers ? Number(numbers[numbers.length - 1]) : null
}

/** File names in human order: part_2 before part_10. */
export function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

export function orderForNumbering<T extends NumberedVideo>(videos: readonly T[], order: NumberingOrder): T[] {
  return [...videos].sort((a, b) => {
    if (order === 'time') {
      // Unscheduled ones go last, in name order.
      if (a.scheduledAt !== b.scheduledAt) {
        if (!a.scheduledAt) return 1
        if (!b.scheduledAt) return -1
        return a.scheduledAt < b.scheduledAt ? -1 : 1
      }
    }
    return compareNames(a.filename, b.filename) || a.id - b.id
  })
}

/** The {total} a set of videos implies (the person can still type another). */
export function impliedTotal(videos: readonly NumberedVideo[]): number {
  const fromExport = Math.max(0, ...videos.map((v) => v.source?.total ?? 0))
  if (fromExport) return fromExport
  const fromNames = Math.max(0, ...videos.map((v) => partFromFilename(v.filename) ?? 0))
  return Math.max(fromNames, videos.length)
}

/** Each video's caption with its numbers filled in, keyed by video id. */
export function numberCaptions(
  caption: string,
  videos: readonly NumberedVideo[],
  opts: { order: NumberingOrder; start: number; total?: number },
): Map<number, string> {
  const total = opts.total ?? impliedTotal(videos)
  const out = new Map<number, string>()
  orderForNumbering(videos, opts.order).forEach((v, i) => {
    const n = opts.start + i
    const part = v.source?.part ?? partFromFilename(v.filename) ?? n
    out.set(
      v.id,
      caption
        .replaceAll('{n}', String(n))
        .replaceAll('{part}', String(part))
        .replaceAll('{total}', String(total)),
    )
  })
  return out
}

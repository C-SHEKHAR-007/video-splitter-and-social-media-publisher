export interface ByteRange {
  start: number
  end: number // inclusive
}

/**
 * Parses a single HTTP Range header against a file size.
 * Returns null for "no range" (serve everything), 'invalid' for an unsatisfiable range.
 */
export function parseRange(header: string | null, size: number): ByteRange | null | 'invalid' {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return 'invalid'
  const [, startText = '', endText = ''] = match
  if (startText === '' && endText === '') return 'invalid'

  let start: number
  let end: number
  if (startText === '') {
    // Suffix range: the last N bytes.
    const suffix = Number(endText)
    if (suffix === 0) return 'invalid'
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(startText)
    end = endText === '' ? size - 1 : Math.min(Number(endText), size - 1)
  }
  if (start >= size || start > end) return 'invalid'
  return { start, end }
}

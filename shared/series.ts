import { compareNames, partFromFilename } from './captionNumbers'

/*
 * A series is the parts of one story. Parts Reel Studio exported belong to their Studio project;
 * other files belong together when their names match once the episode number is taken off
 * ("Kismat_ki_aankhe_part_7.mp4" → "Kismat_ki_aankhe"). Derived, never stored: renaming a series only
 * changes the name shown (series settings), not how videos are grouped.
 */

export interface SeriesMember {
  id: number
  filename: string
  source: { project: string; part: number } | null
}

export interface SeriesIdentity {
  /** Stable id: "p:<project folder>" or "n:<name without its number>". */
  key: string
  /** The name shown until the person renames it. */
  name: string
}

const COPY_MARKER = /\s*\(\d+\)\s*$/
// The marker (part, episode, ep, e, p) only as a word of its own: "aankhe 3" keeps its "e".
const TRAILING_NUMBER = /(?:(?:^|[\s_\-.#:]+)(?:part|episode|ep|e|p))?[\s_\-.#:]*\d{1,4}\s*$/i

/** The file name without extension, copy marker and episode number: what parts of a series share. */
export function seriesStem(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '').replace(COPY_MARKER, '')
  const stem = base.replace(TRAILING_NUMBER, '').replace(/[\s_\-.#:|]+$/, '')
  return stem || base
}

/** A readable name from a stem: underscores to spaces. */
export function seriesDisplayName(stem: string): string {
  return stem.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim()
}

export function seriesOf(v: SeriesMember): SeriesIdentity {
  if (v.source?.project) {
    const folder = v.source.project.split(/[/\\]/).filter(Boolean).pop() ?? v.source.project
    return { key: `p:${v.source.project}`, name: folder }
  }
  const stem = seriesStem(v.filename)
  return { key: `n:${stem.toLowerCase()}`, name: seriesDisplayName(stem) }
}

/** The video's episode number: the exported part number, else the one in its file name. */
export function episodeOf(v: SeriesMember): number | null {
  return v.source?.part ?? partFromFilename(v.filename)
}

/** Episode order: by number, unnumbered ones last by name. */
export function compareEpisodes(a: SeriesMember, b: SeriesMember): number {
  const ea = episodeOf(a)
  const eb = episodeOf(b)
  if (ea !== null && eb !== null && ea !== eb) return ea - eb
  if (ea === null && eb !== null) return 1
  if (eb === null && ea !== null) return -1
  return compareNames(a.filename, b.filename) || a.id - b.id
}

/** Groups videos into series (two or more parts); the rest are returned as `single`. */
export function groupSeries<T extends SeriesMember>(
  videos: readonly T[],
): { series: Array<SeriesIdentity & { members: T[] }>; single: T[] } {
  const groups = new Map<string, SeriesIdentity & { members: T[] }>()
  for (const v of videos) {
    const id = seriesOf(v)
    const g = groups.get(id.key) ?? { ...id, members: [] }
    g.members.push(v)
    groups.set(id.key, g)
  }
  const series: Array<SeriesIdentity & { members: T[] }> = []
  const single: T[] = []
  for (const g of groups.values()) {
    if (g.members.length >= 2) series.push({ ...g, members: g.members.sort(compareEpisodes) })
    else single.push(...g.members)
  }
  series.sort((a, b) => compareNames(a.name, b.name))
  return { series, single }
}

import { episodeOf, groupSeries } from '@shared/series'
import { getAppState } from '../core/db/app-state.js'
import type { Video } from '../core/db/schema.js'
import type { Publisher } from './context.js'

/** A series' settings (name, caption, hashtags), as saved from the Series screen. */
export interface SeriesSettings {
  name?: string
  caption?: string
  hashtags?: string[]
}

/** A series' saved settings; only well-formed values are taken (a damaged entry never breaks lists). */
export function seriesSettings(pub: Publisher, key: string): SeriesSettings {
  let raw: unknown
  try {
    raw = JSON.parse(getAppState(pub.db, `series:${key}`) ?? '{}')
  } catch {
    return {}
  }
  return cleanSeriesSettings(raw)
}

export function cleanSeriesSettings(raw: unknown): SeriesSettings {
  if (!raw || typeof raw !== 'object') return {}
  const r = raw as Record<string, unknown>
  const out: SeriesSettings = {}
  if (typeof r.name === 'string') out.name = r.name
  if (typeof r.caption === 'string') out.caption = r.caption
  if (Array.isArray(r.hashtags) && r.hashtags.every((h) => typeof h === 'string')) out.hashtags = r.hashtags
  return out
}

export function seriesMember(v: Video) {
  return {
    id: v.id,
    filename: v.filename,
    source:
      v.sourceProject && v.sourcePart !== null ? { project: v.sourceProject, part: v.sourcePart } : null,
  }
}

/** A video's place in its series, in episode order; null when it isn't part of one. */
export function episodePlace(
  pub: Publisher,
  all: readonly Video[],
  id: number,
): {
  label: string
  number: number | null
  index: number
  count: number
  prevId: number | null
  nextId: number | null
} | null {
  for (const s of groupSeries(all.map(seriesMember)).series) {
    const index = s.members.findIndex((m) => m.id === id)
    if (index < 0) continue
    const name = seriesSettings(pub, s.key).name?.trim() || s.name
    const number = episodeOf(s.members[index]!)
    return {
      label: number !== null ? `${name} · Ep ${number}` : name,
      number,
      index,
      count: s.members.length,
      prevId: s.members[index - 1]?.id ?? null,
      nextId: s.members[index + 1]?.id ?? null,
    }
  }
  return null
}

/**
 * "Kismat Ki Aankh · Ep 7" for every video that is a numbered episode of a series (its saved name if
 * renamed), so lists can say which episode goes out instead of a long file name.
 */
export function episodeLabels(pub: Publisher, all: readonly Video[]): Map<number, string> {
  const out = new Map<number, string>()
  for (const s of groupSeries(all.map(seriesMember)).series) {
    const name = seriesSettings(pub, s.key).name?.trim() || s.name
    for (const m of s.members) {
      const ep = episodeOf(m)
      if (ep !== null) out.set(m.id, `${name} · Ep ${ep}`)
    }
  }
  return out
}

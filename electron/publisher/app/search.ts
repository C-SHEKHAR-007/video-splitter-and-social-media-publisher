import type { SearchResults } from '@shared/publishing'
import { episodeOf, groupSeries } from '@shared/series'
import { listPosts } from '../core/db/platform-post-repository.js'
import { videos } from '../core/db/schema.js'
import type { Publisher } from './context.js'
import { episodeLabels, seriesMember, seriesSettings } from './series-labels.js'

/*
 * One search box for Publish (PLAN rev 21): videos by episode name, file name, caption, title or
 * hashtag, and series by name. Every word must match; an exact episode number ("kismat 7") ranks first.
 */

const MAX_VIDEOS = 20
const MAX_SERIES = 10

export function search(pub: Publisher, query: string): SearchResults {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)
  if (!words.length) return { videos: [], series: [] }
  const all = pub.db.select().from(videos).all()
  const labels = episodeLabels(pub, all)
  const ig = new Map(listPosts(pub.db, 'instagram').map((p) => [p.videoId, p]))
  const numbers = words.filter((w) => /^\d+$/.test(w)).map(Number)

  const found = all
    .map((v) => {
      const label = labels.get(v.id) ?? null
      const hay = [label, v.filename, v.caption, v.title, ...(v.hashtags ?? []).map((h) => `#${h}`)]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!words.every((w) => hay.includes(w))) return null
      const ep = episodeOf(seriesMember(v))
      const name = (label ?? v.filename).toLowerCase()
      const score =
        (ep !== null && numbers.includes(ep) ? 4 : 0) +
        (name.startsWith(words[0]!) ? 2 : 0) +
        (words.every((w) => name.includes(w)) ? 1 : 0)
      return { v, label, score }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.score - a.score || b.v.id - a.v.id)
    .slice(0, MAX_VIDEOS)

  const series = groupSeries(all.map(seriesMember))
    .series.map((s) => ({
      key: s.key,
      name: seriesSettings(pub, s.key).name?.trim() || s.name,
      episodes: s.members.length,
    }))
    .filter((s) => words.filter((w) => !/^\d+$/.test(w)).every((w) => s.name.toLowerCase().includes(w)))
    .filter(() => words.some((w) => !/^\d+$/.test(w)))
    .slice(0, MAX_SERIES)

  return {
    videos: found.map(({ v, label }) => ({
      id: v.id,
      filename: v.filename,
      label,
      caption: v.caption ? v.caption.slice(0, 120) : null,
      state: v.state,
      instagramState: ig.get(v.id)?.state ?? null,
    })),
    series,
  }
}

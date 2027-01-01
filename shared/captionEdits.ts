import { numberCaptions, type NumberedVideo, type NumberingOrder } from './captionNumbers'
import { episodeOf, seriesOf } from './series'

/*
 * Caption and hashtag changes for many videos at once, worked out per video from what each already
 * has: replace the caption, add a line at the start or end, find and replace, and replace / add / remove
 * hashtags. Numbering ({n} {part} {total}) fills in whatever text is added. Pure: the dialog previews the
 * result, then saves it video by video.
 */

export type CaptionMode = 'replace' | 'prepend' | 'append' | 'find'
export type TagMode = 'replace' | 'add' | 'remove'

/** Facebook and Instagram both cut captions at 2,200 characters; Instagram takes 30 hashtags. */
export const CAPTION_LIMIT = 2200
export const HASHTAG_LIMIT = 30

export interface EditableVideo extends Omit<NumberedVideo, 'source'> {
  caption: string | null
  hashtags: string[]
  source: { part: number; total: number; project?: string; label?: string | null } | null
}

/** {name}: the series (its project, or the file name without its number); {label}: the part's label. */
function fillNames(text: string, v: EditableVideo): string {
  if (!/\{(name|label)\}/.test(text)) return text
  const member = {
    id: v.id,
    filename: v.filename,
    source: v.source?.project ? { project: v.source.project, part: v.source.part } : null,
  }
  const ep = episodeOf(member)
  return text
    .replaceAll('{name}', seriesOf(member).name)
    .replaceAll(
      '{label}',
      v.source?.label || (ep !== null ? `Part ${ep}` : v.filename.replace(/\.[^.]+$/, '')),
    )
}

export interface CaptionEdit {
  mode: CaptionMode
  /** The caption, the line to add, or (find) the replacement. May hold {n} {part} {total}. */
  text: string
  /** Find & replace: what to look for. */
  find?: string
  matchCase?: boolean
  numbering?: { order: NumberingOrder; start: number; total?: number }
}

export interface TagEdit {
  mode: TagMode
  tags: string[]
}

export interface PlannedEdit {
  caption: string | null
  hashtags: string[]
  /** Which fields change. */
  captionChanged: boolean
  tagsChanged: boolean
  /** Over the limits once changed. */
  tooLong: boolean
  tooManyTags: boolean
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** "#story, #Hindi kahani" → ["story", "Hindi", "kahani"]. */
export function parseTags(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((t) => t.replace(/^#+/, '').trim())
    .filter(Boolean)
}

/** Hashtags written inside a caption ("…the end #story"). */
export function inlineTags(caption: string): string[] {
  // Letters, digits, _ and the vowel signs of scripts like Devanagari (\p{M}).
  return [...caption.matchAll(/(?:^|\s)#([\p{L}\p{M}\p{N}_]+)/gu)].map((m) => m[1]!)
}

/** What is posted: the caption, then the hashtags (as the publisher builds it). */
export function postedText(caption: string | null, hashtags: readonly string[]): string {
  return [caption?.trim() ?? '', hashtags.map((h) => `#${h}`).join(' ')].filter(Boolean).join('\n\n')
}

/** Distinct hashtags in the post, those in the caption included (Instagram counts them all). */
export function hashtagCount(caption: string | null, hashtags: readonly string[]): number {
  return new Set([...inlineTags(caption ?? ''), ...hashtags].map((t) => t.toLowerCase())).size
}

function editTags(current: readonly string[], edit: TagEdit): string[] {
  if (edit.mode === 'replace') return edit.tags.length ? [...edit.tags] : [...current]
  const key = (t: string) => t.toLowerCase()
  if (edit.mode === 'add') {
    const have = new Set(current.map(key))
    return [...current, ...edit.tags.filter((t) => !have.has(key(t)) && have.add(key(t)))]
  }
  const drop = new Set(edit.tags.map(key))
  return current.filter((t) => !drop.has(key(t)))
}

function editCaption(current: string | null, text: string, edit: CaptionEdit): string | null {
  const now = current ?? ''
  switch (edit.mode) {
    case 'replace':
      return text.trim() ? text : current
    case 'prepend':
      return text.trim() ? (now ? `${text}\n${now}` : text) : current
    case 'append':
      return text.trim() ? (now ? `${now}\n${text}` : text) : current
    case 'find': {
      if (!edit.find) return current
      const re = new RegExp(escape(edit.find), edit.matchCase ? 'g' : 'gi')
      return now.replace(re, () => text)
    }
  }
}

/** Each video's caption and hashtags after the edits, keyed by video id. */
export function planEdits(
  videos: readonly EditableVideo[],
  caption: CaptionEdit,
  tags: TagEdit,
): Map<number, PlannedEdit> {
  const filled = caption.numbering ? numberCaptions(caption.text, videos, caption.numbering) : null
  const out = new Map<number, PlannedEdit>()
  for (const v of videos) {
    const text = fillNames(filled?.get(v.id) ?? caption.text, v)
    const nextCaption = editCaption(v.caption, text, caption)
    const nextTags = editTags(v.hashtags, tags)
    const captionChanged = (nextCaption ?? '') !== (v.caption ?? '')
    const tagsChanged = nextTags.join(' ') !== v.hashtags.join(' ')
    out.set(v.id, {
      caption: nextCaption,
      hashtags: nextTags,
      captionChanged,
      tagsChanged,
      tooLong: postedText(nextCaption, nextTags).length > CAPTION_LIMIT,
      tooManyTags: hashtagCount(nextCaption, nextTags) > HASHTAG_LIMIT,
    })
  }
  return out
}

/** Why a changed caption or hashtags can't be saved (the publisher refuses them over these limits), or null. */
export function overLimit(p: PlannedEdit): string | null {
  if (p.captionChanged && (p.caption?.length ?? 0) > CAPTION_LIMIT)
    return 'the caption would be over 2,200 characters'
  if (p.tagsChanged && p.hashtags.length > HASHTAG_LIMIT) return 'it would have over 30 hashtags'
  return null
}

/** How many of the planned edits change something, and how many break a limit. */
export function summarizeEdits(plan: ReadonlyMap<number, PlannedEdit>): {
  changed: number
  tooLong: number
  tooManyTags: number
} {
  let changed = 0
  let tooLong = 0
  let tooManyTags = 0
  for (const p of plan.values()) {
    if (p.captionChanged || p.tagsChanged) changed++
    if (p.tooLong) tooLong++
    if (p.tooManyTags) tooManyTags++
  }
  return { changed, tooLong, tooManyTags }
}

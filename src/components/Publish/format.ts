import type { PostState, VideoState } from '@shared/publishing'
import { STATE_LABEL } from './labels'

export const stateLabel = (s: VideoState | PostState) => STATE_LABEL[s] ?? s

/** What an overdue post says instead of its state: never sent, or sent and not confirmed live. */
export function overdueLabel(state: VideoState | PostState): { label: string; title: string } {
  return state === 'SCHEDULED'
    ? {
        label: 'Not confirmed',
        title: 'Its time passed and Facebook hasn’t confirmed it is live: use “Check with Facebook”',
      }
    : {
        label: 'Missed',
        title: 'Its time passed before it was posted. Decide on Home: reschedule, push back or skip',
      }
}

/**
 * Typed into a date field: the time it means, or null for none. Undefined while it isn't a time yet (a
 * year half typed reads as year 2): the field keeps what is typed and nothing changes.
 */
export function typedTime(value: string): string | null | undefined {
  if (!value) return null
  const iso = fromLocalInput(value)
  return iso && new Date(iso).getFullYear() >= 2000 ? iso : undefined
}

/** Why a picked time can't be saved (it has passed), or null. */
export function pastTime(platform: string, at: string | null, now = Date.now()): string | null {
  return at && Date.parse(at) <= now ? `Pick a ${platform} time in the future.` : null
}

/** What Retry did on a platform, and the posts it left alone. */
export function retryText(
  platform: 'facebook' | 'instagram',
  r: { reset: number; lost: number },
  autopilot: boolean,
): string {
  const next =
    platform === 'instagram' || autopilot
      ? 'they go out again with the next run'
      : 'send them again with Publish plan'
  const parts = [
    r.reset ? `${r.reset} failed post(s) reset: ${next}` : '',
    r.lost ? `${r.lost} left alone: they may be live already. Check, then Retry each one` : '',
  ].filter(Boolean)
  return parts.length ? parts.join('. ') : 'None of them had failed'
}

/** What "Instagram = Facebook times" did. */
export function instagramPlanText(r: {
  planned: number
  skipped: ReadonlyArray<{ reason: string }>
}): string {
  const why = r.skipped[0]?.reason
  if (r.planned)
    return `Instagram planned for ${r.planned} video(s)${why ? `; ${r.skipped.length} left out (${why})` : ''}`
  return `Nothing new planned on Instagram: ${why ?? 'the videos need a Facebook time first, or they have the same times already'}`
}

/** "in 2 h 5 min" / "5 min ago". */
export function relative(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return ''
  const diff = Date.parse(iso) - now
  const abs = Math.abs(diff)
  const min = Math.round(abs / 60_000)
  const text =
    min < 1
      ? 'less than a minute'
      : min < 60
        ? `${min} min`
        : min < 48 * 60
          ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`
          : `${Math.round(min / 1440)} days`
  return diff >= 0 ? `in ${text}` : `${text} ago`
}

export function when(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Value for <input type="datetime-local"> from an ISO time, and back. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  // The year in four digits too: while "2027" is typed the field holds 0002, 0020, …
  return `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export function fromLocalInput(value: string): string | null {
  if (!value) return null
  const ms = new Date(value).getTime()
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

export const inputClass =
  'h-8 rounded-lg border border-line bg-app/70 px-2.5 text-[13px] transition-colors hover:border-faint/70 focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:opacity-50'

/** The project folder relative to the workspace root, as the publisher stores it. */
export function projectRel(projectDir: string | null, root: string | null): string | null {
  if (!projectDir || !root || !projectDir.startsWith(`${root}/`)) return null
  return projectDir.slice(root.length + 1)
}

/** A job's result as readable rows: labels in words, empty values left out, lists and objects summarised. */
export function resultRows(result: unknown): Array<[string, string]> {
  if (result === null || typeof result !== 'object') return [['Result', String(result)]]
  const rows: Array<[string, string]> = []
  for (const [key, value] of Object.entries(result as Record<string, unknown>)) {
    if (value === null || value === undefined || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    const label = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase())
    const text = Array.isArray(value)
      ? `${value.length} item${value.length === 1 ? '' : 's'}`
      : typeof value === 'object'
        ? Object.entries(value as Record<string, unknown>)
            .map(([k, v]) => `${k}: ${String(v)}`)
            .join(', ')
        : typeof value === 'boolean'
          ? value
            ? 'yes'
            : 'no'
          : String(value)
    rows.push([label, text])
  }
  return rows.length ? rows : [['Result', 'nothing to report']]
}

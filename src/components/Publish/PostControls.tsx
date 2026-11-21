import { useEffect, useRef, useState } from 'react'
import { CalendarClock, Pencil, Send, SkipForward } from 'lucide-react'
import type { PublishAction, VideoPatch } from '@shared/publishing'
import { askConfirm } from '@/store/confirmStore'
import { act, pub } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { Portal } from '../ui/Portal'
import { notifyUndo, snapshotPlans } from './undo'
import { fromLocalInput, inputClass, relative, toLocalInput, when } from './format'

/*
 * Row controls for a planned post, so a queue can be run from the list itself: change its time,
 * post it now, or skip it. The same rules as the video panel apply (the publisher checks them):
 * a post already sent or being published can't be changed.
 */

export type PostPlatform = 'facebook' | 'instagram'

const NAME: Record<PostPlatform, string> = { facebook: 'Facebook', instagram: 'Instagram' }

/** `scheduledAt` undefined keeps the post's time (a skipped post stays where it was in the list). */
function patchFor(platform: PostPlatform, action: PublishAction, scheduledAt?: string | null): VideoPatch {
  const p = scheduledAt === undefined ? { action } : { action, scheduledAt }
  return platform === 'instagram' ? { instagram: p } : p
}

/** Applies one change to one post; true when it went through. */
async function change(
  id: number,
  platform: PostPlatform,
  action: PublishAction,
  scheduledAt: string | null | undefined,
  done: string,
): Promise<boolean> {
  // Noted first, so the message can offer Undo.
  const before = await snapshotPlans([id]).catch(() => null)
  const r = await act(pub('bulkUpdate', { ids: [id], patch: patchFor(platform, action, scheduledAt) }))
  if (!r) return false
  const refused = r.skipped[0]
  if (refused) {
    useUiStore.getState().notify(refused.reason, 'warn')
    return false
  }
  if (before) notifyUndo(done, before, { [platform]: true })
  else useUiStore.getState().notify(done)
  return true
}

/**
 * The post's time as a button: click it to pick another time (any time from a minute from now), with
 * quick +1 hour / +1 day steps. Read-only text when the post can't be changed.
 */
export function TimeCell(props: {
  id: number
  platform: PostPlatform
  /** The current time (ISO), or null for "post now". */
  at: string | null
  editable: boolean
  className?: string
  /** What to show; defaults to the local time, or "now". */
  label?: string
}) {
  const [open, setOpen] = useState<DOMRect | null>(null)
  const ref = useRef<HTMLButtonElement>(null)
  const text = props.label ?? (props.at ? when(props.at) : 'now')
  if (!props.editable)
    return (
      <span className={props.className} title={props.at ? relative(props.at) : undefined}>
        {text}
      </span>
    )
  return (
    <>
      <button
        ref={ref}
        type="button"
        data-testid="post-time"
        className={`group/time inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left hover:bg-fg/[0.06] hover:text-fg ${props.className ?? ''}`}
        title={`${props.at ? `${relative(props.at)} · ` : ''}Click to change the time`}
        onClick={() => setOpen(ref.current?.getBoundingClientRect() ?? null)}
      >
        <span className="truncate">{text}</span>
        <Pencil size={11} className="shrink-0 opacity-0 transition-opacity group-hover/time:opacity-70" />
      </button>
      {open && (
        <TimePicker
          anchor={open}
          id={props.id}
          platform={props.platform}
          at={props.at}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}

function TimePicker(props: {
  anchor: DOMRect
  id: number
  platform: PostPlatform
  at: string | null
  onClose: () => void
}) {
  const { onClose } = props
  const box = useRef<HTMLDivElement>(null)
  // Start from its time, or the next full hour when it has none (or it's already past). Worked out
  // once, when the picker opens.
  const [{ start, earliest }] = useState(() => {
    const now = new Date()
    const next = new Date(now)
    next.setHours(next.getHours() + 1, 0, 0, 0)
    const at = props.at && Date.parse(props.at) > now.getTime() ? props.at : next.toISOString()
    return { start: at, earliest: toLocalInput(now.toISOString()) }
  })
  const [value, setValue] = useState(toLocalInput(start))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    // The list may scroll or the window resize: the picker would point at the wrong row.
    const gone = () => onClose()
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', key, true)
    window.addEventListener('resize', gone)
    document.addEventListener('scroll', gone, true)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', key, true)
      window.removeEventListener('resize', gone)
      document.removeEventListener('scroll', gone, true)
    }
  }, [onClose])

  const shift = (ms: number) => {
    const base = fromLocalInput(value) ?? start
    setValue(toLocalInput(new Date(Date.parse(base) + ms).toISOString()))
    setError(null)
  }
  const save = async () => {
    const iso = fromLocalInput(value)
    if (!iso) return setError('Pick a date and time.')
    if (Date.parse(iso) < Date.now() + 60_000) return setError('Pick a time in the future.')
    setSaving(true)
    const ok = await change(
      props.id,
      props.platform,
      'SCHEDULE',
      iso,
      `${NAME[props.platform]}: moved to ${when(iso)}`,
    )
    setSaving(false)
    if (ok) onClose()
  }

  const width = 300
  const left = Math.max(8, Math.min(props.anchor.left, window.innerWidth - width - 8))
  // Below the time, or above it when there's no room.
  const below = props.anchor.bottom + 170 < window.innerHeight
  return (
    <Portal>
      <div
        ref={box}
        role="dialog"
        aria-label={`New ${NAME[props.platform]} time`}
        data-testid="post-time-picker"
        className="fixed z-50 rounded-xl border border-line bg-panel p-3 shadow-xl shadow-shade/40"
        style={{
          left,
          width,
          ...(below
            ? { top: props.anchor.bottom + 6 }
            : { bottom: window.innerHeight - props.anchor.top + 6 }),
        }}
      >
        <p className="mb-2 text-[12px] font-medium text-muted">New {NAME[props.platform]} time</p>
        <input
          type="datetime-local"
          autoFocus
          className={`${inputClass} w-full`}
          data-testid="post-time-input"
          value={value}
          min={earliest}
          onChange={(e) => {
            setValue(e.target.value)
            setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save()
          }}
        />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {(
            [
              ['+1 hour', 3600_000],
              ['+1 day', 86_400_000],
              ['−1 hour', -3600_000],
            ] as const
          ).map(([label, ms]) => (
            <button
              key={label}
              type="button"
              className="rounded-md border border-line px-2 py-0.5 text-[12px] text-muted hover:border-faint hover:text-fg"
              onClick={() => shift(ms)}
            >
              {label}
            </button>
          ))}
        </div>
        {error && <p className="mt-2 text-[12px] text-danger">{error}</p>}
        <div className="mt-3 flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            icon={<CalendarClock size={13} />}
            data-testid="post-time-save"
            disabled={saving}
            onClick={() => void save()}
          >
            Save
          </Button>
        </div>
      </div>
    </Portal>
  )
}

/**
 * "Post now" and "Skip" for one row. Instagram: post now is confirmed here and goes out with the next
 * run. Facebook: post now is marked, then `onFacebookPostNow` opens the Send plan (Facebook only
 * publishes through a plan you confirm).
 */
export function PostActions(props: {
  id: number
  platform: PostPlatform
  filename: string
  /** Already set to post now: no "Post now" button. */
  postingNow?: boolean
  /** Already skipped: no "Skip" button (pick a time to plan it again). */
  skipped?: boolean
  onFacebookPostNow?: (id: number) => void
}) {
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }
  const name = NAME[props.platform]
  return (
    <span className="flex shrink-0 items-center gap-1">
      {!props.postingNow && (
        <Button
          icon={<Send size={13} />}
          data-testid="post-now"
          disabled={busy}
          title={`Post it on ${name} now instead of at its time`}
          onClick={() =>
            void run(async () => {
              if (props.platform === 'facebook') {
                if (await change(props.id, 'facebook', 'POST_NOW', null, 'Facebook: set to post now'))
                  props.onFacebookPostNow?.(props.id)
                return
              }
              const sure = await askConfirm({
                title: 'Post on Instagram now?',
                message: `${props.filename} goes live on Instagram with the next run (within a few minutes), instead of at its time.`,
                confirmLabel: 'Post now',
              })
              if (sure)
                await change(props.id, 'instagram', 'POST_NOW', null, 'Instagram: posting with the next run')
            })
          }
        >
          Post now
        </Button>
      )}
      {!props.skipped && (
        <Button
          icon={<SkipForward size={13} />}
          data-testid="post-skip"
          disabled={busy}
          title={`Don’t post it on ${name} (you can plan it again from the video panel)`}
          onClick={() =>
            void run(() =>
              change(props.id, props.platform, 'SKIP', undefined, `${name}: skipped ${props.filename}`),
            )
          }
        >
          Skip
        </Button>
      )}
    </span>
  )
}

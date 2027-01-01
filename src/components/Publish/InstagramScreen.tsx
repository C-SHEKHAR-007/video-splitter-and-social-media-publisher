import { useState } from 'react'
import { INSTAGRAM_MAX_SECONDS, type InstagramQueueItem, type PostState } from '@shared/publishing'
import { CalendarClock, Play, RotateCcw } from 'lucide-react'
import { askConfirm } from '@/store/confirmStore'
import {
  act,
  durationLimitLabel,
  errorText,
  pub,
  useInstagramMaxSeconds,
  usePublishQuery,
  usePublishStore,
} from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { CatchUpDialog } from './CatchUpDialog'
import { InstagramConnection } from './InstagramConnection'
import { LostActions } from './LostActions'
import { Modal } from './Modal'
import { PostActions, TimeCell } from './PostControls'
import { Badge, Card, ErrorNote, FileName, Meter, PageHeader, Spinner, StateBadge } from './ui'
import { inputClass, relative, when } from './format'
import { retryMany } from './retry'
import { STATE_LABEL } from './labels'

const NEXT_LABEL: Record<string, string> = {
  prepare: 'Preparing next',
  publish: 'Posting next',
  wait: 'Waiting',
  reconcile: 'Checking',
  done: 'Live',
  failed: 'Failed',
  skipped: 'Skipped',
}

export function InstagramScreen() {
  const { data, error } = usePublishQuery('instagramStatus', {})
  const [offset, setOffset] = useState('0')
  const [catchUp, setCatchUp] = useState(false)
  const [scheduling, setScheduling] = useState(false)
  const fbConnected = usePublishStore((s) => Boolean(s.overview?.account.pageName))
  const open = usePublishStore((s) => s.openVideo)
  const notify = useUiStore((s) => s.notify)
  const run = (p: Promise<unknown>, ok: string) =>
    void p.then(() => notify(ok)).catch((err: unknown) => notify(errorText(err), 'warn'))

  if (error) return <ErrorNote>{error}</ErrorNote>
  if (!data) return <Spinner />
  if (!data.connected)
    return (
      <div data-testid="publish-instagram">
        <PageHeader title="Instagram" sub="Instagram Reels, posted at their time by the background loop" />
        <InstagramConnection />
      </div>
    )

  return (
    <div data-testid="publish-instagram">
      <PageHeader
        title="Instagram"
        sub={`@${data.username ?? data.igUserId}`}
        actions={
          <>
            <Button
              icon={<CalendarClock size={14} />}
              data-testid="instagram-auto-schedule"
              title="Give every Instagram-ready video without an Instagram time the next free Instagram slot"
              onClick={() => setScheduling(true)}
            >
              Auto-schedule
            </Button>
            <Button icon={<RotateCcw size={14} />} onClick={() => void retryMany('instagram')}>
              Retry failed
            </Button>
            <Button
              variant="primary"
              icon={<Play size={14} />}
              data-testid="instagram-run"
              onClick={() =>
                run(pub('instagramRunCycle', {}), 'Instagram: preparing and posting what is due')
              }
            >
              Run now
            </Button>
          </>
        }
      />
      <div className="mb-4">
        <InstagramConnection />
      </div>
      {scheduling && <InstagramScheduleDialog onClose={() => setScheduling(false)} />}
      {data.paused && (
        <div className="mb-4 flex items-center gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-3">
          <p className="flex-1 text-danger">Instagram publishing is paused: {data.paused}</p>
          <Button
            onClick={async () => {
              if (
                await askConfirm({
                  title: 'Resume Instagram publishing?',
                  message: 'For “posting too fast” blocks, wait at least 24 hours first.',
                  confirmLabel: 'Resume publishing',
                })
              )
                run(pub('instagramResume', {}), 'Instagram publishing resumed')
            }}
          >
            Resume publishing
          </Button>
        </div>
      )}
      <div className={`mb-4 grid gap-4 ${fbConnected ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
        <Card title="Quota (24 h)">
          <Meter label="Posts" used={data.quota.used} limit={data.quota.limit} />
          {data.quota.freesAt && (
            <p className="mt-1 text-[12px] text-muted">Next slot frees {relative(data.quota.freesAt)}</p>
          )}
        </Card>
        <Card title="Posts">
          <div className="flex flex-wrap gap-1.5">
            {(['READY', 'HELD', 'UPLOADED', 'PUBLISHED', 'FAILED'] as const).map((s) => (
              <Badge key={s} tone={s === 'FAILED' && data.counts[s] ? 'error' : undefined}>
                {STATE_LABEL[s]?.toLowerCase()} {data.counts[s] ?? 0}
              </Badge>
            ))}
          </div>
        </Card>
        {fbConnected && (
          <Card title="Plan from Facebook">
            <p className="mb-2 text-[12px] text-muted">Same videos and times as Facebook, shifted by:</p>
            <div className="flex gap-2">
              <input
                className={`${inputClass} w-24`}
                type="number"
                value={offset}
                onChange={(e) => setOffset(e.target.value)}
                aria-label="Offset minutes"
              />
              <span className="self-center text-muted">min</span>
              <Button
                className="ml-auto"
                onClick={async () => {
                  const offsetMinutes = Number(offset) || 0
                  const preview = await act(pub('instagramPlan', { offsetMinutes, apply: false }))
                  if (!preview) return
                  if (!preview.planned) {
                    notify(
                      preview.skipped.length
                        ? `Nothing to plan: ${preview.skipped.length} video(s) can’t go to Instagram (${preview.skipped[0]?.reason})`
                        : 'Nothing to plan: no Facebook post has a time yet, or they are all on Instagram already',
                      'warn',
                    )
                    return
                  }
                  const left = preview.skipped.length
                    ? `${preview.skipped.length} video(s) stay off Instagram (${preview.skipped[0]?.reason}${preview.skipped.length > 1 ? ', …' : ''}).`
                    : 'Each gets its Facebook time.'
                  if (
                    await askConfirm({
                      title: `Plan ${preview.planned} Instagram post(s)?`,
                      message: offsetMinutes ? `${left} Times are shifted by ${offsetMinutes} min.` : left,
                      confirmLabel: 'Plan them',
                    })
                  )
                    run(
                      pub('instagramPlan', { offsetMinutes, apply: true }),
                      `Planned ${preview.planned} Instagram post(s)`,
                    )
                }}
              >
                Plan
              </Button>
            </div>
          </Card>
        )}
      </div>

      {data.overdue.length > 0 && (
        <Card
          title="Missed their time"
          className="mb-4 border-warn/40"
          action={<Button onClick={() => setCatchUp(true)}>Decide</Button>}
        >
          <List items={data.overdue} open={open} overdue />
        </Card>
      )}
      <Card title="Queue">
        {data.queue.length ? (
          <>
            <p className="mb-1 text-[12px] text-muted">
              Click a time to move a post. Post now and Skip are at the end of each row (point at it).
            </p>
            <List items={data.queue} open={open} editable />
          </>
        ) : (
          <p className="text-muted">No Instagram posts planned.</p>
        )}
      </Card>
      {data.recent.length > 0 && (
        <Card title="Latest live and skipped" className="mt-4" testId="ig-recent">
          <List items={data.recent} open={open} editable />
        </Card>
      )}
      {catchUp && (
        <CatchUpDialog ids={data.overdue.map((o) => o.videoId)} onClose={() => setCatchUp(false)} />
      )}
    </div>
  )
}

/** Instagram posts that can still be moved, posted now or skipped (as in the publisher). */
const IG_CHANGEABLE: PostState[] = ['NEW', 'READY', 'HELD', 'FAILED', 'UPLOADED', 'SKIPPED']

function List({
  items,
  open,
  editable = false,
  overdue = false,
}: {
  items: InstagramQueueItem[]
  open: (id: number) => void
  /** Time, Post now and Skip right in the row. */
  editable?: boolean
  overdue?: boolean
}) {
  return (
    <ul className="divide-y divide-line">
      {items.map((i) => {
        const changeable = editable && IG_CHANGEABLE.includes(i.state) && !i.lost
        return (
          <li key={i.videoId} className="group flex items-center gap-3 py-2" data-testid="ig-queue-item">
            <StateBadge state={i.state} overdue={overdue} />
            <button
              type="button"
              className="flex min-w-0 flex-1 text-left hover:underline"
              onClick={() => open(i.videoId)}
            >
              <FileName name={i.filename} />
            </button>
            <TimeCell
              id={i.videoId}
              platform="instagram"
              at={i.dueAt}
              editable={changeable}
              className="w-44 shrink-0 text-[12px] text-muted"
              label={i.state === 'SKIPPED' ? 'skipped · set a time' : undefined}
            />
            <span className="w-60 shrink-0 truncate text-[12px]" title={reasonText(i) || undefined}>
              <span className="text-fg">{NEXT_LABEL[i.next] ?? i.next}</span>
              {reasonText(i) ? <span className="text-faint"> · {reasonText(i)}</span> : null}
            </span>
            {editable && i.lost && <LostActions id={i.videoId} platform="instagram" />}
            {editable && !i.lost && (
              <span className="flex w-[168px] shrink-0 justify-end opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                {changeable && (
                  <PostActions
                    id={i.videoId}
                    platform="instagram"
                    filename={i.filename}
                    postingNow={i.action === 'POST_NOW'}
                    skipped={i.state === 'SKIPPED'}
                  />
                )}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** "prepares Thu 11:00" — the time in local terms, not an ISO string. */
function reasonText(i: { reason: string | null; until?: string | null }): string {
  if (!i.reason) return ''
  if (!i.until) return i.reason
  const at = new Date(i.until).toLocaleString(undefined, {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
  return i.reason === 'prepared closer to its time' ? `prepares ${at}` : `${i.reason} · until ${at}`
}

/** Instagram's own schedule: the next free Instagram slots for videos without an Instagram time. */
function InstagramScheduleDialog({ onClose }: { onClose: () => void }) {
  const { data, error } = usePublishQuery('instagramSchedule', { apply: false }, { live: 'none' })
  const notify = useUiStore((s) => s.notify)
  const igMax = useInstagramMaxSeconds()
  return (
    <Modal
      title="Auto-schedule Instagram"
      onClose={onClose}
      testId="instagram-schedule"
      footer={
        <>
          <Button className="ml-auto" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            data-testid="instagram-schedule-apply"
            disabled={!data?.rows.length}
            onClick={async () => {
              const r = await act(pub('instagramSchedule', { apply: true }))
              if (r) {
                notify(`${r.rows.length} Instagram post(s) scheduled`)
                onClose()
              }
            }}
          >
            Schedule {data?.rows.length ?? 0}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-muted">
        Uses your Reel posting times (Settings → Publishing) and the Instagram daily limit, independent of
        Facebook. Videos over {durationLimitLabel(igMax)} can’t go to Instagram
        {igMax === INSTAGRAM_MAX_SECONDS ? ' (set up video storage for longer Reels)' : ''}.
      </p>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Spinner />}
      {data && data.rows.length === 0 && (
        <p className="text-muted">Every Instagram-ready video already has a time.</p>
      )}
      {data && data.rows.length > 0 && (
        <ul className="max-h-72 space-y-1 overflow-y-auto">
          {data.rows.map((r) => (
            <li key={r.videoId} className="flex justify-between gap-3">
              <FileName name={r.filename} />
              <span className="shrink-0 text-muted">{when(r.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

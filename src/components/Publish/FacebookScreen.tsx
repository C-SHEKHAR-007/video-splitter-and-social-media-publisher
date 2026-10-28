import { useState, type ReactNode } from 'react'
import { CalendarClock, Inbox, RefreshCw, RotateCcw, Send } from 'lucide-react'
import type { VideoState, VideoSummary } from '@shared/publishing'
import { act, pub, usePublishQuery, usePublishStore } from '@/store/publishStore'
import { Button } from '../ui/Button'
import { AutoScheduleDialog, PublishPlanDialog } from './dialogs'
import { FacebookConnection } from './FacebookConnection'
import { PostActions, TimeCell } from './PostControls'
import { Badge, Card, Empty, Meter, PageHeader, PlatformMark, StateBadge } from './ui'
import { relative, when } from './format'
import { STATE_LABEL } from './labels'

/**
 * Facebook on its own: the Page connection, then everything about Facebook posts: what is planned but
 * not sent yet, what Facebook has scheduled, what is live, what failed.
 */
export function FacebookScreen() {
  const overview = usePublishStore((s) => s.overview)
  const accounts = usePublishQuery('accounts', {}, { live: 'settings' })
  const connected = accounts.data?.facebook.connected ?? false
  const [dialog, setDialog] = useState<'plan' | 'schedule' | null>(null)
  const go = usePublishStore((s) => s.go)
  const anyPost = usePublishQuery('listVideos', { filter: { states: [...FB_LISTED] }, limit: 1 })
  const [sendIds, setSendIds] = useState<number[] | null>(null)
  const openJob = usePublishStore((s) => s.openJob)

  return (
    <div data-testid="publish-facebook">
      <PageHeader
        title="Facebook"
        sub={
          accounts.data?.facebook.connected && accounts.data.facebook.pageName ? (
            <span className="flex items-center gap-2">
              <PlatformMark platform="facebook" /> {accounts.data.facebook.pageName}
            </span>
          ) : (
            'Your Facebook Page: Reels and Page videos, scheduled natively by Facebook'
          )
        }
        actions={
          connected ? (
            <>
              <Button
                icon={<RefreshCw size={14} />}
                title="Ask Facebook about uploads still processing and posts whose time has passed"
                onClick={() => void act(pub('reconcile', {})).then((r) => r && openJob(r.jobId))}
              >
                Check with Facebook
              </Button>
              <Button icon={<CalendarClock size={14} />} onClick={() => setDialog('schedule')}>
                Auto-schedule
              </Button>
              <Button
                variant="primary"
                icon={<Send size={14} />}
                data-testid="facebook-publish-plan"
                onClick={() => setDialog('plan')}
              >
                Publish plan
              </Button>
            </>
          ) : null
        }
      />
      <div className="mb-4">
        <FacebookConnection />
      </div>

      {connected && overview && (
        <>
          <div className="mb-4 grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Card title="Limits (rolling 24 h)">
              <div className="grid gap-3 sm:grid-cols-2">
                <Meter
                  label="Uploads"
                  used={overview.quotas.uploads.used}
                  limit={overview.quotas.uploads.limit}
                />
                <Meter label="Reels" used={overview.quotas.reels.used} limit={overview.quotas.reels.limit} />
              </div>
            </Card>
            <Card title="Counts">
              <div className="flex flex-wrap gap-1.5">
                {(['READY', 'HELD', 'SCHEDULED', 'PUBLISHED', 'FAILED'] as const).map((s) => (
                  <Badge key={s} tone={s === 'FAILED' && overview.counts[s] ? 'error' : undefined}>
                    {STATE_LABEL[s]?.toLowerCase()} {overview.counts[s]}
                  </Badge>
                ))}
              </div>
            </Card>
          </div>
          {anyPost.data?.total === 0 && (
            <Empty icon={<Inbox size={22} />} title="Nothing planned for Facebook yet">
              <p className="mb-3">
                Give your videos a time with Auto-schedule, or open one in the Library and choose Post now.
              </p>
              <div className="flex justify-center gap-2">
                <Button onClick={() => go('library')}>Open the Library</Button>
                <Button
                  variant="primary"
                  icon={<CalendarClock size={14} />}
                  onClick={() => setDialog('schedule')}
                >
                  Auto-schedule
                </Button>
              </div>
            </Empty>
          )}
          <div className="space-y-4">
            <PostList
              title="Planned, not sent to Facebook yet"
              hint="Send them and Facebook schedules each one itself: it goes live at its time even with Reel Studio closed. Click a time to move a post; Post now and Skip are at the end of each row."
              states={['READY', 'HELD']}
              testId="fb-list-planned"
              editable
              onPostNow={(id) => setSendIds([id])}
              action={(v) =>
                v.state === 'READY' && v.action ? (
                  <Button icon={<Send size={13} />} onClick={() => setSendIds([v.id])}>
                    Send
                  </Button>
                ) : null
              }
              footer={(items) =>
                items.length > 1 ? (
                  <Button
                    variant="primary"
                    icon={<Send size={13} />}
                    onClick={() => setSendIds(items.map((v) => v.id))}
                  >
                    Send all {items.length} to Facebook
                  </Button>
                ) : null
              }
            />
            <PostList
              title="Scheduled on Facebook"
              states={['SCHEDULED', 'UPLOADING', 'FINISHING', 'PROCESSING']}
              testId="fb-list-scheduled"
            />
            <PostList
              title="Failed"
              states={['FAILED']}
              testId="fb-list-failed"
              action={(v) => (
                <Button
                  icon={<RotateCcw size={13} />}
                  onClick={() => void act(pub('retry', { ids: [v.id] }), 'Reset: it can be published again')}
                >
                  Retry
                </Button>
              )}
            />
            <PostList title="Live" states={['PUBLISHED']} testId="fb-list-live" limit={10} />
          </div>
        </>
      )}

      {dialog === 'plan' && <PublishPlanDialog onClose={() => setDialog(null)} />}
      {dialog === 'schedule' && <AutoScheduleDialog onClose={() => setDialog(null)} />}
      {sendIds && <PublishPlanDialog ids={sendIds} onClose={() => setSendIds(null)} />}
    </div>
  )
}

/** Every state one of the lists below shows. */
const FB_LISTED: VideoState[] = [
  'READY',
  'HELD',
  'SCHEDULED',
  'UPLOADING',
  'FINISHING',
  'PROCESSING',
  'FAILED',
  'PUBLISHED',
]

function PostList(props: {
  title: string
  hint?: string
  states: VideoState[]
  testId: string
  limit?: number
  action?: (v: VideoSummary) => ReactNode
  footer?: (items: VideoSummary[]) => ReactNode
  /** Planned, not sent yet: change the time, post now or skip right in the row. */
  editable?: boolean
  /** Post now was chosen in a row: open the Send plan for it. */
  onPostNow?: (id: number) => void
}) {
  const open = usePublishStore((s) => s.openVideo)
  const { data } = usePublishQuery('listVideos', {
    filter: { states: props.states },
    limit: props.limit ?? 100,
  })
  const items = data?.items ?? []
  if (!items.length) return null
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          {props.title} <Badge>{data?.total ?? items.length}</Badge>
        </span>
      }
      testId={props.testId}
    >
      {props.hint && <p className="mb-2 text-[12px] text-muted">{props.hint}</p>}
      <ul className="divide-y divide-line">
        {items.map((v) => {
          const at = v.state === 'PUBLISHED' ? v.publishedAt : v.scheduledAt
          return (
            <li key={v.id} className="group flex items-center gap-3 py-2" data-testid="fb-post">
              <StateBadge state={v.state} />
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left hover:underline"
                onClick={() => open(v.id)}
              >
                {v.source ? `Part ${v.source.part}/${v.source.total} · ` : ''}
                {v.caption || v.filename}
              </button>
              {!v.caption?.trim() && ['READY', 'HELD'].includes(v.state) && (
                <span
                  className="shrink-0 text-[12px] text-warn"
                  title="Facebook won’t take it without a caption"
                >
                  no caption
                </span>
              )}
              {v.target === 'VIDEO' && <Badge>Page video</Badge>}
              {props.editable ? (
                <TimeCell
                  id={v.id}
                  platform="facebook"
                  at={v.action === 'POST_NOW' ? null : at}
                  editable
                  className="w-56 shrink-0 justify-end text-[12px] text-muted"
                  label={
                    v.action === 'POST_NOW'
                      ? 'post now'
                      : at
                        ? `${when(at)} · ${relative(at)}`
                        : 'no time · set one'
                  }
                />
              ) : (
                <span className="w-56 shrink-0 text-right text-[12px] text-muted" title={at ?? undefined}>
                  {v.action === 'POST_NOW' && v.state === 'READY'
                    ? 'post now'
                    : at
                      ? `${when(at)} · ${relative(at)}`
                      : (v.lastError ?? 'no time')}
                </span>
              )}
              {props.editable && (
                <span className="opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                  <PostActions
                    id={v.id}
                    platform="facebook"
                    filename={v.filename}
                    postingNow={v.action === 'POST_NOW'}
                    onFacebookPostNow={props.onPostNow}
                  />
                </span>
              )}
              {props.action?.(v)}
            </li>
          )
        })}
      </ul>
      {props.footer && <div className="mt-2">{props.footer(items)}</div>}
    </Card>
  )
}

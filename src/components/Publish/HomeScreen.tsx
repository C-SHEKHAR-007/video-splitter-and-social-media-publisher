import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Circle,
  Info,
  Library,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  SkipForward,
  Trash2,
  XCircle,
} from 'lucide-react'
import type { AttentionItem } from '@shared/publishing'
import { askConfirm } from '@/store/confirmStore'
import { act, errorText, pub, usePublishQuery, usePublishStore } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { CatchUpDialog } from './CatchUpDialog'
import { AutoScheduleDialog, BulkEditDialog, PublishPlanDialog } from './dialogs'
import { Badge, Card, Empty, ErrorNote, FileName, Meter, PageHeader, PlatformMark, Spinner, Stat } from './ui'
import { countdown, useNow } from '../Home/effects'
import { PipelineFlow } from './PipelineFlow'
import { relative, when } from './format'
import { retryMany, settleDeleted } from './retry'
import { notifyUndo, snapshotPlans } from './undo'

export function HomeScreen() {
  const overview = usePublishStore((s) => s.overview)
  const error = usePublishStore((s) => s.error)
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])

  if (!overview) return error ? <ErrorNote>{error}</ErrorNote> : <Spinner />
  const o = overview
  const live = o.counts.PUBLISHED + (o.instagramCounts.PUBLISHED ?? 0)

  return (
    <div data-testid="publish-home">
      <PageHeader
        actions={<LiveChip />}
        title="Publishing"
        sub={
          o.account.pageName ? (
            <span className="flex items-center gap-2">
              <PlatformMark platform="facebook" /> {o.account.pageName}
              {o.account.instagram && (
                <>
                  <PlatformMark platform="instagram" /> @{o.account.instagram}
                </>
              )}
            </span>
          ) : (
            'Not connected yet'
          )
        }
      />
      <SetupGuide libraryTotal={o.total} />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="home-stats">
        <Stat
          label="In the library"
          value={o.total}
          hint={`${o.counts.NEW} not planned yet`}
          icon={<Library size={16} />}
        />
        <Stat
          label="Waiting to post"
          value={
            o.counts.READY +
            o.counts.HELD +
            o.counts.SCHEDULED +
            (o.instagramCounts.READY ?? 0) +
            (o.instagramCounts.UPLOADED ?? 0)
          }
          hint="Facebook and Instagram"
          tone="info"
          icon={<CalendarClock size={16} />}
        />
        <Stat
          label="Live"
          value={live}
          hint={`${o.counts.PUBLISHED} Facebook · ${o.instagramCounts.PUBLISHED ?? 0} Instagram`}
          tone="live"
          icon={<Radio size={16} />}
        />
        <Stat
          label="Need a look"
          value={o.counts.FAILED + (o.instagramCounts.FAILED ?? 0)}
          hint="failed"
          tone={o.counts.FAILED + (o.instagramCounts.FAILED ?? 0) ? 'error' : 'muted'}
          iconTone={o.counts.FAILED + (o.instagramCounts.FAILED ?? 0) ? 'error' : 'ok'}
          icon={<ShieldAlert size={16} />}
        />
      </div>

      <Card
        title="Live pipeline"
        className="glow-border mb-4 border-transparent hover:border-transparent"
        testId="pipeline"
        action={<span className="whitespace-nowrap text-[11px] text-faint">library → live</span>}
      >
        <PipelineFlow overview={o} />
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card title="Needs your attention" testId="attention">
            {o.attention.length === 0 ? (
              <p className="flex items-center gap-2 text-ok">
                <CheckCircle2 size={15} /> All good. Nothing needs you right now.
              </p>
            ) : (
              <ul className="space-y-2">
                {o.attention.map((a, i) => (
                  <AttentionRow key={a.kind} item={a} index={i} />
                ))}
              </ul>
            )}
          </Card>
          <AutomationCard />
        </div>
        <div className="space-y-4">
          <Card title="Next posts" testId="next-posts">
            {o.next.length === 0 ? (
              <p className="text-muted">Nothing scheduled. Plan posts in the Queue or Calendar.</p>
            ) : (
              <ul className="space-y-2">
                {o.next.map((n, i) => (
                  <li
                    key={`${n.platform}-${n.videoId}`}
                    className={`flex animate-fade-up items-center gap-2 ${i === 0 ? 'rounded-lg border border-accent/30 bg-accent/[0.07] px-2 py-1.5' : 'px-2'}`}
                    style={{ animationDelay: `${i * 60}ms`, animationFillMode: 'both' }}
                  >
                    <PlatformMark platform={n.platform} />
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 text-left hover:underline"
                      onClick={() => usePublishStore.getState().openVideo(n.videoId)}
                    >
                      {n.label ? (
                        <span className="truncate" title={n.filename} data-testid="next-label">
                          {n.label}
                        </span>
                      ) : (
                        <FileName name={n.filename} />
                      )}
                    </button>
                    {i === 0 ? (
                      <Countdown at={n.at} />
                    ) : (
                      <span className="text-[12px] text-muted" title={when(n.at)}>
                        {relative(n.at)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Limits (rolling 24 h)">
            <div className="space-y-3">
              <Meter label="Facebook uploads" used={o.quotas.uploads.used} limit={o.quotas.uploads.limit} />
              <Meter label="Reels" used={o.quotas.reels.used} limit={o.quotas.reels.limit} />
              <Meter
                label="Instagram posts"
                used={o.quotas.instagram.used}
                limit={o.quotas.instagram.limit}
              />
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}

function AttentionRow({ item, index = 0 }: { item: AttentionItem; index?: number }) {
  const go = usePublishStore((s) => s.go)
  const showVideos = usePublishStore((s) => s.showVideos)
  // The Queue with just these videos (selected), or the whole Queue when the item names none.
  const show = () => (item.videoIds?.length ? showVideos(item.videoIds, item.title) : go('queue'))
  const showButton = (
    <Button data-testid="attention-show" onClick={show}>
      Show
    </Button>
  )
  const notify = useUiStore((s) => s.notify)
  // The videos as they were when a dialog opened: the item's own list changes while it is open.
  const [open, setOpen] = useState<{
    dialog: 'catch-up' | 'plan' | 'edit' | 'schedule'
    ids: number[]
  } | null>(null)
  const openDialog = (dialog: 'catch-up' | 'plan' | 'edit' | 'schedule') =>
    setOpen({ dialog, ids: item.videoIds ?? [] })
  const close = () => setOpen(null)
  const icon =
    item.severity === 'error' ? (
      <XCircle size={16} className="text-danger" />
    ) : item.severity === 'warn' ? (
      <AlertTriangle size={16} className="text-warn" />
    ) : (
      <Info size={16} className="text-info" />
    )
  const run = (p: Promise<unknown>, ok: string) =>
    void p.then(() => notify(ok)).catch((err: unknown) => notify(errorText(err), 'warn'))

  const action = (() => {
    switch (item.kind) {
      case 'setup':
        return <Button onClick={() => go('facebook')}>Set up</Button>
      case 'token':
        return <Button onClick={() => go('facebook')}>Reconnect</Button>
      case 'paused':
        return (
          <Button
            data-testid="resume-facebook"
            onClick={async () => {
              const ok = await askConfirm({
                title: 'Resume Facebook publishing?',
                message:
                  'Only resume after you checked the Page in Meta Business Suite. Uploads start again.',
                confirmLabel: 'Resume publishing',
              })
              if (ok) run(pub('resumePublishing', {}), 'Facebook publishing resumed')
            }}
          >
            Resume publishing
          </Button>
        )
      case 'instagram-paused':
      case 'instagram-login':
      case 'instagram-storage':
        return <Button onClick={() => go('instagram')}>Open Instagram</Button>
      case 'overdue':
      case 'facebook-overdue':
        return (
          <Button
            data-testid={item.kind === 'overdue' ? 'catch-up-open' : 'fb-catch-up-open'}
            onClick={() => openDialog('catch-up')}
          >
            Decide
          </Button>
        )
      case 'facebook-pending':
        return item.severity === 'info' && item.title.startsWith('Sending') ? null : (
          <Button
            variant="primary"
            data-testid="send-to-facebook"
            icon={<Send size={13} />}
            onClick={() => openDialog('plan')}
          >
            Send to Facebook
          </Button>
        )
      case 'same-caption':
        return (
          <Button data-testid="number-captions" onClick={() => openDialog('edit')}>
            Number them
          </Button>
        )
      case 'no-caption':
        return (
          <Button data-testid="add-captions" onClick={() => openDialog('edit')}>
            Add captions
          </Button>
        )
      case 'unplanned':
        return (
          <Button data-testid="schedule-unplanned" onClick={() => openDialog('schedule')}>
            Auto-schedule
          </Button>
        )
      case 'timezone': {
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
        return (
          <Button
            data-testid="use-system-timezone"
            onClick={() =>
              run(pub('updateSettings', { values: { TIMEZONE: zone } }), `Posts are now timed in ${zone}`)
            }
          >
            Use {zone}
          </Button>
        )
      }
      case 'scheduler':
        return <Button onClick={() => go('jobs')}>Open jobs</Button>
      case 'failed':
      case 'instagram-failed': {
        const ids = item.videoIds
        const facebook = item.kind === 'failed'
        return (
          <span className="flex shrink-0 gap-2">
            <Button
              data-testid="attention-retry"
              icon={<RotateCcw size={13} />}
              onClick={() => void retryMany(facebook ? 'facebook' : 'instagram', ids)}
            >
              Retry all
            </Button>
            {showButton}
          </span>
        )
      }
      case 'newer-export':
        return (
          <span className="flex shrink-0 gap-2">
            <Button
              data-testid="attention-skip-older"
              icon={<SkipForward size={13} />}
              onClick={async () => {
                const ids = item.videoIds ?? []
                if (
                  !ids.length ||
                  !(await askConfirm({
                    title: `Skip ${ids.length} older part(s)?`,
                    message:
                      'They were exported again since: the newer parts are in the queue. The older ones won’t go to Facebook or Instagram (you can undo it right after).',
                    confirmLabel: 'Skip them',
                  }))
                )
                  return
                try {
                  const before = await snapshotPlans(ids)
                  // Each platform on its own: one already on Facebook still gets skipped on Instagram.
                  const fb = await pub('bulkUpdate', { ids, patch: { action: 'SKIP', scheduledAt: null } })
                  const ig = await pub('bulkUpdate', { ids, patch: { instagram: { action: 'SKIP' } } })
                  notifyUndo(`Skipped ${Math.max(fb.updated, ig.updated)} older part(s)`, before, {
                    facebook: true,
                    instagram: true,
                  })
                } catch (err) {
                  notify(errorText(err), 'warn')
                }
              }}
            >
              Skip older parts
            </Button>
            {showButton}
          </span>
        )
      // May be live already: settled together, but sent again only one by one.
      case 'facebook-lost':
      case 'instagram-lost':
        return (
          <span className="flex shrink-0 gap-2">
            <Button
              data-testid="attention-deleted"
              icon={<Trash2 size={13} />}
              onClick={() =>
                void settleDeleted(
                  item.kind === 'facebook-lost' ? 'facebook' : 'instagram',
                  item.videoIds ?? [],
                )
              }
            >
              They were deleted
            </Button>
            {showButton}
          </span>
        )
      case 'instagram-unsure':
      case 'held':
      case 'missing-files':
        return showButton
      case 'stuck':
        return (
          <Button
            icon={<RefreshCw size={13} />}
            onClick={() => run(pub('reconcile', {}), 'Checking with Facebook…')}
          >
            Check again
          </Button>
        )
      default:
        return null
    }
  })()

  return (
    <li
      className="flex animate-fade-up items-start gap-3 rounded-lg border border-line bg-app/50 px-3 py-2.5 transition-colors hover:border-faint/60"
      style={{ animationDelay: `${index * 70}ms`, animationFillMode: 'both' }}
      data-testid={`attention-${item.kind}`}
    >
      <span className="mt-0.5">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {item.title} {item.count ? <Badge>{item.count}</Badge> : null}
        </p>
        <p className="text-[12px] text-muted">{item.detail}</p>
      </div>
      {action}
      {open?.dialog === 'catch-up' && (
        <CatchUpDialog
          ids={open.ids}
          platform={item.kind === 'facebook-overdue' ? 'facebook' : 'instagram'}
          onClose={close}
        />
      )}
      {open?.dialog === 'plan' && <PublishPlanDialog ids={open.ids} onClose={close} />}
      {open?.dialog === 'edit' && (
        <BulkEditDialog
          ids={open.ids}
          // Same caption everywhere: start from it, with each video's part number added.
          initialCaption={item.kind === 'same-caption' && item.caption ? `${item.caption} {part}` : ''}
          onClose={close}
        />
      )}
      {open?.dialog === 'schedule' && <AutoScheduleDialog ids={open.ids} onClose={close} />}
    </li>
  )
}

export function NotSetUp() {
  const go = usePublishStore((s) => s.go)
  return (
    <Empty title="Connect a Facebook Page first">
      <p className="mb-3">
        Publishing needs your Meta app and a Page. You can also import everything from reel-cli.
      </p>
      <Button variant="primary" onClick={() => go('facebook')}>
        Open Accounts
      </Button>
    </Empty>
  )
}

/**
 * The two switches that make publishing hands-off: the background loop (Instagram at its time, checks
 * with Facebook) and autopilot (planned Facebook posts are sent to Facebook by themselves).
 */
function AutomationCard() {
  const scheduler = usePublishStore((s) => s.scheduler)
  if (!scheduler) return null
  const background = !scheduler.paused
  return (
    <Card title="Automatic publishing" testId="automation">
      <div className="space-y-3">
        <Switch
          testId="toggle-background"
          on={background}
          label="Background publishing"
          detail={
            scheduler.blockedBy
              ? scheduler.blockedBy
              : background
                ? `Posts Instagram at its time and confirms Facebook posts went live. Last check ${scheduler.lastRunAt ? relative(scheduler.lastRunAt) : 'not yet'}.`
                : 'Off: nothing is posted to Instagram and nothing is checked until you start it.'
          }
          onChange={(on) => void act(pub('setScheduler', { paused: !on }))}
        />
        <Switch
          testId="toggle-autopilot"
          on={scheduler.autopilot}
          label="Autopilot for Facebook"
          detail={
            scheduler.autopilot
              ? 'Planned posts are sent to Facebook by themselves (Facebook then posts each at its time, even with the app closed), and held ones go up as the daily limits free up.'
              : 'Off: planned Facebook posts wait for you to send them (Send to Facebook / Publish plan).'
          }
          onChange={(on) =>
            void act(
              pub('setScheduler', { autopilot: on }),
              on ? 'Autopilot on: planned posts go to Facebook by themselves' : 'Autopilot off',
            )
          }
        />
      </div>
    </Card>
  )
}

function Switch(props: {
  on: boolean
  label: string
  detail: string
  testId: string
  onChange: (on: boolean) => void
}) {
  return (
    <div className="flex items-start gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={props.on}
        aria-label={props.label}
        data-testid={props.testId}
        onClick={() => props.onChange(!props.on)}
        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors ${
          props.on ? 'bg-accent shadow-[0_0_12px_rgba(139,92,246,0.5)]' : 'bg-raised ring-1 ring-line'
        }`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-[left] ${
            props.on ? 'left-[18px]' : 'left-0.5'
          }`}
        />
      </button>
      <div className="min-w-0">
        <p className="font-medium">{props.label}</p>
        <p className="text-[12px] text-muted">{props.detail}</p>
      </div>
    </div>
  )
}

/** First steps, shown until publishing can actually post: Meta app, Page, Instagram, something to post. */
function SetupGuide({ libraryTotal }: { libraryTotal: number }) {
  const go = usePublishStore((s) => s.go)
  const { data: accounts } = usePublishQuery('accounts', {}, { live: 'settings' })
  if (!accounts) return null
  const steps = [
    {
      done: accounts.facebook.connected,
      title: 'Connect Facebook',
      detail: accounts.facebook.appConfigured
        ? 'Your Page: log in once in your browser; the token stays in the system keyring.'
        : 'Add your Meta app ID and secret (Settings → Publishing), then connect your Page.',
      action: () => go(accounts.facebook.appConfigured ? 'facebook' : 'settings'),
      label: accounts.facebook.appConfigured ? 'Connect' : 'Open Settings',
    },
    {
      done: accounts.instagram.connected,
      title: 'Connect Instagram',
      detail:
        'Through your Page, or its own direct login (no Page needed). Optional if you only post to Facebook.',
      action: () => go('instagram'),
      label: 'Connect',
    },
    {
      done: libraryTotal > 0,
      title: 'Add something to post',
      detail: 'Export from Studio with “Send to publishing” ticked, or add videos in the Library.',
      action: () => go('library'),
      label: 'Library',
    },
  ]
  // Ready once either platform is connected and there is something to post.
  if ((accounts.facebook.connected || accounts.instagram.connected) && libraryTotal > 0) return null
  const next = steps.find((st) => !st.done)
  return (
    <section data-testid="setup-guide" className="glass glow-border mb-4 animate-fade-up rounded-xl p-4">
      <h2 className="mb-3 text-[14px] font-semibold">Get publishing set up</h2>
      <ol className="grid gap-2 md:grid-cols-3">
        {steps.map((st, i) => (
          <li
            key={st.title}
            data-testid="setup-step"
            data-done={st.done}
            className={`flex flex-col gap-1.5 rounded-lg border p-3 ${
              st === next ? 'border-accent/60 bg-accent/10' : 'border-line bg-app/40'
            }`}
          >
            <span className="flex items-center gap-2 font-medium">
              {st.done ? (
                <CheckCircle2 size={15} className="shrink-0 text-ok" />
              ) : (
                <Circle size={15} className="shrink-0 text-faint" />
              )}
              {i + 1}. {st.title}
            </span>
            <span className="text-[12px] text-muted">{st.detail}</span>
            {!st.done && (
              <Button
                variant={st === next ? 'primary' : 'default'}
                className="mt-auto self-start"
                icon={<ArrowRight size={13} />}
                onClick={st.action}
              >
                {st.label}
              </Button>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Ticking time to the next post. */
function Countdown({ at }: { at: string }) {
  const now = useNow(1000)
  return (
    <span
      className="digits text-[12px] font-semibold text-accent-fg"
      title={when(at)}
      data-testid="next-countdown"
    >
      in {countdown(Date.parse(at) - now)}
    </span>
  )
}

/** Whether the background loop is posting, with a live dot. */
function LiveChip() {
  const scheduler = usePublishStore((s) => s.scheduler)
  const [label, tone, live] = scheduler?.lastError
    ? ['Background stopped', 'text-danger', false]
    : scheduler?.paused
      ? ['Background off', 'text-warn', false]
      : scheduler?.running
        ? ['Publishing in the background', 'text-ok', true]
        : ['Starting…', 'text-muted', false]
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-line/80 bg-panel/60 px-3 py-1.5 text-[12px] text-muted">
      <span className={`status-dot ${tone}`} data-live={live ? 'true' : undefined} />
      {label}
    </span>
  )
}

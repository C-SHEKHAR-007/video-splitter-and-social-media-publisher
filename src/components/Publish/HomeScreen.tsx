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
  Send,
  ShieldAlert,
  XCircle,
} from 'lucide-react'
import type { AttentionItem, Overview } from '@shared/publishing'
import { askConfirm } from '@/store/confirmStore'
import { act, errorText, pub, usePublishQuery, usePublishStore } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { CatchUpDialog } from './CatchUpDialog'
import { AutoScheduleDialog, BulkEditDialog, PublishPlanDialog } from './dialogs'
import { Badge, Card, Empty, ErrorNote, FileName, Meter, PageHeader, PlatformMark, Spinner, Stat } from './ui'
import { relative, when } from './format'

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

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card title="Needs your attention" testId="attention">
            {o.attention.length === 0 ? (
              <p className="flex items-center gap-2 text-emerald-400">
                <CheckCircle2 size={15} /> All good. Nothing needs you right now.
              </p>
            ) : (
              <ul className="space-y-2">
                {o.attention.map((a) => (
                  <AttentionRow key={a.kind} item={a} />
                ))}
              </ul>
            )}
          </Card>
          <Card title="Pipeline">
            <Pipeline overview={o} />
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Next posts" testId="next-posts">
            {o.next.length === 0 ? (
              <p className="text-muted">Nothing scheduled. Plan posts in the Queue or Calendar.</p>
            ) : (
              <ul className="space-y-2">
                {o.next.map((n) => (
                  <li key={`${n.platform}-${n.videoId}`} className="flex items-center gap-2">
                    <PlatformMark platform={n.platform} />
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 text-left hover:underline"
                      onClick={() => usePublishStore.getState().openVideo(n.videoId)}
                    >
                      <FileName name={n.filename} />
                    </button>
                    <span className="text-[12px] text-muted" title={when(n.at)}>
                      {relative(n.at)}
                    </span>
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
          <AutomationCard />
        </div>
      </div>
    </div>
  )
}

function AttentionRow({ item }: { item: AttentionItem }) {
  const go = usePublishStore((s) => s.go)
  const notify = useUiStore((s) => s.notify)
  const [catchUp, setCatchUp] = useState(false)
  const [plan, setPlan] = useState(false)
  const [edit, setEdit] = useState(false)
  const [schedule, setSchedule] = useState(false)
  const icon =
    item.severity === 'error' ? (
      <XCircle size={16} className="text-red-400" />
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
            onClick={() => setCatchUp(true)}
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
            onClick={() => setPlan(true)}
          >
            Send to Facebook
          </Button>
        )
      case 'no-caption':
        return (
          <Button data-testid="add-captions" onClick={() => setEdit(true)}>
            Add captions
          </Button>
        )
      case 'unplanned':
        return (
          <Button data-testid="schedule-unplanned" onClick={() => setSchedule(true)}>
            Auto-schedule
          </Button>
        )
      case 'scheduler':
        return <Button onClick={() => go('jobs')}>Open jobs</Button>
      case 'failed':
      case 'held':
      case 'missing-files':
      case 'newer-export':
        return <Button onClick={() => go('queue')}>Show</Button>
      case 'instagram-failed':
        return <Button onClick={() => go('instagram')}>Show</Button>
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
      className="flex items-start gap-3 rounded-lg border border-line bg-app/50 px-3 py-2.5"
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
      {catchUp && item.videoIds && (
        <CatchUpDialog
          ids={item.videoIds}
          platform={item.kind === 'facebook-overdue' ? 'facebook' : 'instagram'}
          onClose={() => setCatchUp(false)}
        />
      )}
      {plan && <PublishPlanDialog ids={item.videoIds} onClose={() => setPlan(false)} />}
      {edit && item.videoIds && <BulkEditDialog ids={item.videoIds} onClose={() => setEdit(false)} />}
      {schedule && item.videoIds && (
        <AutoScheduleDialog ids={item.videoIds} onClose={() => setSchedule(false)} />
      )}
    </li>
  )
}

function Pipeline({ overview }: { overview: Overview }) {
  const labels: Record<string, string> = {
    library: 'Unplanned',
    scheduled: 'Planned',
    uploading: 'Uploading',
    processing: 'On Meta',
    live: 'Live',
  }
  const max = Math.max(1, ...overview.pipeline.map((p) => p.facebook + p.instagram))
  return (
    <div className="grid grid-cols-5 gap-2">
      {overview.pipeline.map((p) => (
        <div key={p.key} className="rounded-lg border border-line bg-app/50 p-2.5">
          <div
            className="truncate whitespace-nowrap text-[11px] uppercase tracking-wide text-faint"
            title={labels[p.key]}
          >
            {labels[p.key]}
          </div>
          <div className="mt-2 flex h-16 items-end gap-1">
            <div
              className="flex-1 rounded-t bg-[#1877f2]/80"
              style={{ height: `${(p.facebook / max) * 100}%`, minHeight: p.facebook ? 3 : 0 }}
              title={`Facebook ${p.facebook}`}
            />
            <div
              className="flex-1 rounded-t bg-[#d6249f]/80"
              style={{ height: `${(p.instagram / max) * 100}%`, minHeight: p.instagram ? 3 : 0 }}
              title={`Instagram ${p.instagram}`}
            />
          </div>
          <div className="mt-1 flex justify-between text-[12px] tabular-nums">
            <span>{p.facebook}</span>
            <span>{p.instagram}</span>
          </div>
        </div>
      ))}
    </div>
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
    <section
      data-testid="setup-guide"
      className="glass glow-border mb-4 animate-fade-up rounded-xl p-4"
    >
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
                <CheckCircle2 size={15} className="shrink-0 text-emerald-400" />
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

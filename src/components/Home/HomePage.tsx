import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  Clapperboard,
  Film,
  FolderOpen,
  Gauge as GaugeIcon,
  Layers,
  Plus,
  Radio,
  Rocket,
  Send,
  Sparkles,
  Timer,
} from 'lucide-react'
import { DEVELOPER } from '@shared/developer'
import type { Overview } from '@shared/publishing'
import type { WorkspaceProject } from '@shared/workspace'
import { platform } from '@/platform'
import { importVideo } from '@/services/importVideo'
import { openProject } from '@/services/project/projectActions'
import { usePublishQuery, usePublishStore } from '@/store/publishStore'
import { useWorkspaceStore } from '@/store/workspaceStore'
import { relative, when } from '../Publish/format'
import { FileName, PlatformMark } from '../Publish/ui'
import { countdown, greeting, spotlight, useCountUp, useNow } from './effects'
import { Gauge } from './Gauge'
import { SignalNetwork } from './SignalNetwork'

/**
 * The app's front door: what's going on across Studio and Publish, and the way into each. Live data
 * only (workspace projects, the publisher's overview, analytics and activity); nothing here edits.
 */
export function HomePage() {
  const overview = usePublishStore((s) => s.overview)
  const root = useWorkspaceStore((s) => s.root)
  const setMode = usePublishStore((s) => s.setMode)
  const [projects, setProjects] = useState<WorkspaceProject[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const analytics = usePublishQuery('analytics', { days: 14 }, { live: 'videos' })

  useEffect(() => {
    let live = true
    void platform
      .workspaceProjects()
      .then((list) => live && setProjects([...list].sort((a, b) => b.modifiedMs - a.modifiedMs)))
      .catch(() => live && setProjects([]))
    return () => {
      live = false
    }
  }, [root])

  const exports = (projects ?? []).reduce((t, p) => t + p.runs, 0)
  const waiting = overview
    ? overview.counts.READY +
      overview.counts.HELD +
      overview.counts.SCHEDULED +
      (overview.instagramCounts.READY ?? 0) +
      (overview.instagramCounts.UPLOADED ?? 0)
    : 0
  const live = overview ? overview.counts.PUBLISHED + (overview.instagramCounts.PUBLISHED ?? 0) : 0
  const needs = overview?.attention.filter((a) => a.severity !== 'info') ?? []

  const start = async () => setError(await importVideo())
  const portfolio = DEVELOPER.links.find((l) => l.kind === 'portfolio')

  return (
    <div className="min-h-0 overflow-y-auto" data-testid="home">
      <div className="mx-auto flex max-w-[1320px] flex-col gap-5 px-7 py-6">
        {/* Hero */}
        <section
          className="glass glow-border relative grid animate-fade-up items-center gap-6 overflow-hidden rounded-3xl p-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]"
          data-testid="home-hero"
        >
          <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-accent/20 blur-3xl" />
          <div className="relative min-w-0">
            <StatusPill overview={overview} />
            <p className="mt-5 text-[15px] text-muted">
              {greeting()}, {DEVELOPER.name.split(' ')[0]}
            </p>
            <h1 className="mt-1 text-[40px] font-bold leading-[1.08] tracking-[-0.03em]">
              Turn one video into
              <br />
              <span className="text-gradient">a week of Reels.</span>
            </h1>
            <p className="mt-4 max-w-[560px] text-[14px] leading-relaxed text-muted">
              Split it frame-exact, design every part, and let Reel Studio post them to Facebook and Instagram
              on your schedule, even while it sits in the tray.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                data-testid="home-start"
                className="bg-brand-gradient group flex h-11 items-center gap-2 rounded-xl px-5 font-semibold text-white shadow-[0_8px_30px_-8px_rgba(139,92,246,0.85)] transition-all hover:brightness-110 active:scale-[0.98]"
                onClick={() => void start()}
              >
                <Film size={17} /> Start from a video
                <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
              </button>
              <button
                type="button"
                data-testid="home-open"
                className="flex h-11 items-center gap-2 rounded-xl border border-line bg-raised/60 px-4 text-fg/90 transition-all hover:border-accent/50 hover:bg-raised"
                onClick={() => void openProject()}
              >
                <FolderOpen size={16} /> Open project
              </button>
              <button
                type="button"
                className="flex h-11 items-center gap-2 rounded-xl px-3 text-muted transition-colors hover:bg-white/[0.05] hover:text-fg"
                onClick={() => setMode('publish')}
              >
                <Send size={15} /> Go to Publish
              </button>
            </div>
            {error && <p className="mt-3 text-warn">{error}</p>}
            <div className="mt-7 grid max-w-[600px] grid-cols-4 gap-2" data-testid="home-kpis">
              <Kpi label="Projects" value={projects?.length ?? 0} />
              <Kpi label="Exports" value={exports} />
              <Kpi label="Waiting to post" value={waiting} tone="text-violet-300" />
              <Kpi label="Live" value={live} tone="text-info" />
            </div>
          </div>
          <div className="relative hidden lg:block">
            <SignalNetwork
              facebook={nextFor(overview, 'facebook')}
              instagram={nextFor(overview, 'instagram')}
            />
          </div>
        </section>

        {needs.length > 0 && (
          <button
            type="button"
            data-testid="home-attention"
            className="flex animate-fade-up items-center gap-3 rounded-2xl border border-warn/30 bg-warn/[0.07] px-4 py-3 text-left transition-colors hover:border-warn/50"
            onClick={() => usePublishStore.getState().go('home')}
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-warn/15 text-warn">
              <AlertTriangle size={17} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">
                {needs.length === 1 ? needs[0]!.title : `${needs.length} things need you in Publish`}
              </span>
              <span className="block truncate text-[12px] text-muted">
                {needs.length === 1 ? needs[0]!.detail : needs.map((n) => n.title).join(' · ')}
              </span>
            </span>
            <ArrowUpRight size={16} className="text-warn" />
          </button>
        )}

        {/* The two halves of the app */}
        <div className="grid gap-5 md:grid-cols-2">
          <ModeCard
            testId="home-go-studio"
            icon={<Clapperboard size={20} />}
            title="Studio"
            text="Frame any canvas, place the video freely, add text, emoji and images, mark the splits and export every part."
            stats={[
              ['Projects', projects?.length ?? 0],
              ['Exports', exports],
            ]}
            footer={
              projects?.[0] ? (
                <span className="truncate">
                  Last: <span className="text-fg">{projects[0].name}</span> ·{' '}
                  {relative(new Date(projects[0].modifiedMs).toISOString())}
                </span>
              ) : (
                'Start with any video'
              )
            }
            onOpen={() => setMode('studio')}
          />
          <ModeCard
            testId="home-go-publish"
            icon={<Rocket size={20} />}
            title="Publish"
            text="Captions, schedules and both platforms in one queue. Facebook posts natively; Instagram goes out from the background."
            stats={[
              ['Waiting', waiting],
              ['Live', live],
            ]}
            footer={<AccountLine overview={overview} />}
            onOpen={() => setMode('publish')}
            accent="info"
          />
        </div>

        {/* Live signals */}
        <div className="grid gap-5 lg:grid-cols-3">
          <NextPost overview={overview} />
          <Panel
            title="Today’s limits"
            icon={<GaugeIcon size={14} />}
            hint="rolling 24 h"
            testId="home-limits"
          >
            {overview ? (
              <div className="flex items-start justify-around pt-1">
                <Gauge
                  label="Facebook uploads"
                  used={overview.quotas.uploads.used}
                  limit={overview.quotas.uploads.limit}
                />
                <Gauge label="Reels" used={overview.quotas.reels.used} limit={overview.quotas.reels.limit} />
                <Gauge
                  label="Instagram"
                  used={overview.quotas.instagram.used}
                  limit={overview.quotas.instagram.limit}
                />
              </div>
            ) : (
              <Quiet>Publishing is starting…</Quiet>
            )}
          </Panel>
          <Rhythm days={analytics.data?.byDay ?? null} />
        </div>

        {/* Work */}
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <Panel
            title="Recent projects"
            icon={<Layers size={14} />}
            testId="home-projects"
            action={
              <button
                type="button"
                className="text-[12px] text-violet-300 hover:underline"
                onClick={() => setMode('studio')}
              >
                All in Studio
              </button>
            }
          >
            {projects === null ? (
              <Quiet>Loading…</Quiet>
            ) : projects.length === 0 ? (
              <Quiet>
                No projects yet.{' '}
                <button
                  type="button"
                  className="text-violet-300 hover:underline"
                  onClick={() => void start()}
                >
                  Start from a video
                </button>
              </Quiet>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {projects.slice(0, 5).map((p) => (
                  <li key={p.dir}>
                    <ProjectTile project={p} />
                  </li>
                ))}
                <li>
                  <button
                    type="button"
                    data-testid="home-new-project"
                    className="group flex h-full min-h-[66px] w-full items-center gap-3 rounded-xl border border-dashed border-line px-3 py-3 text-left text-muted transition-all hover:border-accent/60 hover:bg-accent/[0.06] hover:text-fg"
                    onClick={() => void start()}
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-dashed border-line text-faint transition-colors group-hover:border-accent/60 group-hover:text-accent">
                      <Plus size={16} />
                    </span>
                    <span>
                      <span className="block font-medium">New from a video</span>
                      <span className="block text-[11.5px] text-faint">
                        Copied into its own project folder
                      </span>
                    </span>
                  </button>
                </li>
              </ul>
            )}
          </Panel>
          <ActivityFeed />
        </div>

        <footer className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line/60 pb-2 pt-4 text-[12px] text-faint">
          <span className="flex items-center gap-1.5">
            <Kbd>Ctrl 1</Kbd> Home <Kbd>Ctrl 2</Kbd> Studio <Kbd>Ctrl 3</Kbd> Publish
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>?</Kbd> all shortcuts in Studio
          </span>
          <span className="ml-auto flex items-center gap-1.5">
            <Sparkles size={12} className="text-accent" /> Crafted by{' '}
            <button
              type="button"
              className="text-muted hover:text-fg"
              title={portfolio?.url}
              onClick={() => portfolio && void platform.publishing.openExternal(portfolio.url)}
            >
              {DEVELOPER.name}
            </button>
          </span>
        </footer>
      </div>
    </div>
  )
}

/** The next post on a platform, short: "next 09:00" today, "Sun 09:00" later; empty when there is none. */
function nextFor(overview: Overview | null, platform: 'facebook' | 'instagram'): string {
  const at = overview?.next.find((n) => n.platform === platform)?.at
  if (!at) return ''
  const d = new Date(at)
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
  return d.toDateString() === new Date().toDateString()
    ? `next ${time}`
    : `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`
}

function StatusPill({ overview }: { overview: Overview | null }) {
  const scheduler = usePublishStore((s) => s.scheduler)
  const paused = overview && (overview.paused.facebook || overview.paused.instagram)
  const [label, tone, liveDot] = paused
    ? ['Publishing paused', 'text-red-400', false]
    : scheduler?.lastError
      ? ['Background publishing stopped', 'text-red-400', false]
      : scheduler?.paused
        ? ['Background publishing off', 'text-warn', false]
        : scheduler?.running
          ? ['Live · publishing in the background', 'text-ok', true]
          : ['Ready', 'text-muted', false]
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-line/80 bg-app/50 px-3 py-1 text-[11.5px] text-muted">
      <span className={`status-dot ${tone}`} data-live={liveDot ? 'true' : undefined} />
      {label}
      <span className="text-faint">·</span>
      <span className="digits text-faint">v{platform.appInfo.version}</span>
    </span>
  )
}

function Kpi({ label, value, tone = '' }: { label: string; value: number; tone?: string }) {
  const shown = useCountUp(value)
  return (
    <div className="rounded-xl border border-line/70 bg-app/40 px-3 py-2.5">
      <div className={`digits text-[22px] font-semibold leading-none ${tone}`}>{shown}</div>
      <div className="mt-1.5 truncate text-[11px] text-muted">{label}</div>
    </div>
  )
}

function ModeCard(props: {
  testId: string
  icon: ReactNode
  title: string
  text: string
  stats: Array<[string, number]>
  footer: ReactNode
  onOpen: () => void
  accent?: 'info'
}) {
  const tile =
    props.accent === 'info'
      ? 'bg-info/15 text-info shadow-[0_0_24px_-6px_rgba(34,211,238,0.8)]'
      : 'bg-accent/20 text-violet-200 shadow-[0_0_24px_-6px_rgba(139,92,246,0.9)]'
  return (
    <button
      type="button"
      data-testid={props.testId}
      onMouseMove={spotlight}
      onClick={props.onOpen}
      className="glass spotlight group flex animate-fade-up flex-col rounded-2xl border border-line/80 p-6 text-left transition-all duration-300 hover:-translate-y-0.5 hover:border-accent/45 hover:shadow-[0_24px_60px_-24px_rgba(139,92,246,0.55)]"
    >
      <div className="flex items-center gap-3">
        <span className={`flex h-11 w-11 items-center justify-center rounded-xl ${tile}`}>{props.icon}</span>
        <span className="text-[20px] font-semibold tracking-tight">{props.title}</span>
        <ArrowUpRight
          size={18}
          className="ml-auto text-faint transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-accent"
        />
      </div>
      <p className="mt-3 text-[13px] leading-relaxed text-muted">{props.text}</p>
      <div className="mt-5 flex gap-6">
        {props.stats.map(([label, value]) => (
          <Stat key={label} label={label} value={value} />
        ))}
      </div>
      <div className="mt-5 flex min-w-0 items-center gap-2 border-t border-line/60 pt-3 text-[12px] text-muted">
        {props.footer}
      </div>
    </button>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  const shown = useCountUp(value)
  return (
    <div>
      <div className="digits text-[26px] font-semibold leading-none">{shown}</div>
      <div className="mt-1 text-[11px] uppercase tracking-[0.12em] text-faint">{label}</div>
    </div>
  )
}

function AccountLine({ overview }: { overview: Overview | null }) {
  if (!overview?.account.pageName && !overview?.account.instagram)
    return <span>Connect Facebook or Instagram to start posting</span>
  return (
    <span className="flex min-w-0 items-center gap-3">
      {overview.account.pageName && (
        <span className="flex min-w-0 items-center gap-1.5">
          <PlatformMark platform="facebook" size={13} />
          <span className="truncate">{overview.account.pageName}</span>
        </span>
      )}
      {overview.account.instagram && (
        <span className="flex min-w-0 items-center gap-1.5">
          <PlatformMark platform="instagram" size={13} />
          <span className="truncate">@{overview.account.instagram}</span>
        </span>
      )}
    </span>
  )
}

function Panel(props: {
  title: string
  icon: ReactNode
  hint?: string
  action?: ReactNode
  testId?: string
  featured?: boolean
  children: ReactNode
}) {
  return (
    <section
      data-testid={props.testId}
      className={`glass flex min-w-0 animate-fade-up flex-col rounded-2xl border border-line/80 p-5 ${props.featured ? 'glow-border border-transparent' : ''}`}
    >
      <header className="mb-4 flex items-center gap-2">
        <span className="text-accent">{props.icon}</span>
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{props.title}</h2>
        {props.hint && <span className="text-[11px] text-faint">· {props.hint}</span>}
        {props.action && <span className="ml-auto">{props.action}</span>}
      </header>
      {props.children}
    </section>
  )
}

function Quiet({ children }: { children: ReactNode }) {
  return <p className="py-3 text-[13px] text-faint">{children}</p>
}

/** T-minus to the next post, ticking. */
function NextPost({ overview }: { overview: Overview | null }) {
  const now = useNow(1000)
  const next = overview?.next[0]
  return (
    <Panel title="Next post" icon={<Timer size={14} />} testId="home-next" featured>
      {next ? (
        <div className="flex flex-col">
          <div className="text-[11px] uppercase tracking-[0.16em] text-faint">T-minus</div>
          <div
            className="digits text-gradient mt-1 text-[40px] font-bold leading-none"
            data-testid="home-countdown"
          >
            {countdown(Date.parse(next.at) - now)}
          </div>
          <div className="mt-4 flex min-w-0 items-center gap-2 text-[13px]">
            <PlatformMark platform={next.platform} size={16} />
            <FileName name={next.filename} className="flex-1 font-medium" />
          </div>
          <div className="mt-1 text-[12px] text-muted">{when(next.at)}</div>
          {overview && overview.next.length > 1 && (
            <div className="mt-3 flex items-center gap-1.5 text-[11.5px] text-faint">
              <CalendarClock size={12} /> then {overview.next.length - 1} more queued
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3">
          <div className="digits text-[40px] font-bold leading-none text-faint/60">--:--:--</div>
          <Quiet>Nothing scheduled yet.</Quiet>
          <button
            type="button"
            className="flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-3 py-1.5 text-[12px] text-violet-200 hover:bg-accent/20"
            onClick={() => usePublishStore.getState().go('queue')}
          >
            <CalendarClock size={13} /> Plan posts in the Queue
          </button>
        </div>
      )}
    </Panel>
  )
}

/** Posts per day over two weeks, Facebook and Instagram stacked. */
function Rhythm({ days }: { days: Array<{ day: string; facebook: number; instagram: number }> | null }) {
  const max = Math.max(1, ...(days ?? []).map((d) => d.facebook + d.instagram))
  const total = (days ?? []).reduce((t, d) => t + d.facebook + d.instagram, 0)
  const shown = useCountUp(total)
  return (
    <Panel title="Posting rhythm" icon={<Activity size={14} />} hint="14 days" testId="home-rhythm">
      <div className="flex items-baseline gap-2">
        <span className="digits text-[28px] font-semibold leading-none">{shown}</span>
        <span className="text-[12px] text-muted">posts went live</span>
      </div>
      <div className="mt-4 flex h-[92px] items-end gap-[5px]">
        {(days ?? Array.from({ length: 14 }, () => null)).map((d, i) => {
          const fb = d?.facebook ?? 0
          const ig = d?.instagram ?? 0
          return (
            <div
              key={d?.day ?? i}
              className="flex h-full flex-1 flex-col justify-end"
              title={d ? `${d.day}: ${fb} Facebook · ${ig} Instagram` : undefined}
            >
              <div
                className="animate-grow-up flex origin-bottom flex-col justify-end overflow-hidden rounded-[4px]"
                style={{ height: `${Math.max(6, ((fb + ig) / max) * 100)}%`, animationDelay: `${i * 35}ms` }}
              >
                {fb + ig === 0 ? (
                  <div className="h-full bg-white/[0.06]" />
                ) : (
                  <>
                    <div className="bg-[linear-gradient(180deg,#f472b6,#d6249f)]" style={{ flex: ig }} />
                    <div className="bg-[linear-gradient(180deg,#a78bfa,#6d28d9)]" style={{ flex: fb }} />
                  </>
                )}
              </div>
            </div>
          )
        })}
      </div>
      <div className="mt-3 flex items-center gap-4 text-[11px] text-faint">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-[#8b5cf6]" /> Facebook
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-[#e1306c]" /> Instagram
        </span>
      </div>
    </Panel>
  )
}

function ProjectTile({ project: p }: { project: WorkspaceProject }) {
  const run = p.lastRun
  const status = !run
    ? { text: 'Not exported yet', tone: 'text-faint' }
    : run.status === 'done'
      ? { text: `${run.done} parts exported`, tone: 'text-ok' }
      : run.status === 'running'
        ? { text: `Exporting ${run.done}/${run.total}`, tone: 'text-violet-300' }
        : { text: `${run.unfinished} part(s) to retry`, tone: 'text-warn' }
  return (
    <button
      type="button"
      data-testid="home-project"
      onMouseMove={spotlight}
      onClick={() => void openProject(p.projectPath)}
      className="spotlight group flex w-full items-center gap-3 rounded-xl border border-line/70 bg-app/40 px-3 py-3 text-left transition-all hover:border-accent/45 hover:bg-app/60"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[linear-gradient(135deg,rgba(139,92,246,0.35),rgba(34,211,238,0.2))] text-violet-100 ring-1 ring-white/10">
        <Film size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{p.name}</span>
        <span className={`block truncate text-[11.5px] ${status.tone}`}>{status.text}</span>
      </span>
      <span className="shrink-0 text-right text-[11px] text-faint">
        {relative(new Date(p.modifiedMs).toISOString())}
        <span className="block">
          {p.runs} export{p.runs === 1 ? '' : 's'}
        </span>
      </span>
    </button>
  )
}

function ActivityFeed() {
  const { data } = usePublishQuery('activity', {}, { live: 'videos' })
  const items = useMemo(() => (data ?? []).slice(0, 7), [data])
  return (
    <Panel
      title="Activity"
      icon={<Radio size={14} />}
      testId="home-activity"
      action={
        <button
          type="button"
          className="text-[12px] text-violet-300 hover:underline"
          onClick={() => usePublishStore.getState().go('activity')}
        >
          View all
        </button>
      }
    >
      {items.length === 0 ? (
        <Quiet>Publishing activity shows up here.</Quiet>
      ) : (
        <ol className="relative ml-1.5 border-l border-line/70">
          {items.map((a, i) => (
            <li key={a.id} className="relative pb-3 pl-4 last:pb-0">
              <span
                className={`absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-panel ${
                  i === 0 ? 'bg-accent shadow-[0_0_10px_2px_rgba(139,92,246,0.7)]' : 'bg-line'
                }`}
              />
              <p className="line-clamp-2 text-[12.5px] leading-snug">{a.message}</p>
              <p className="mt-0.5 text-[11px] text-faint">
                {a.actor === 'you'
                  ? 'You'
                  : a.actor === 'scheduler'
                    ? 'Background'
                    : a.actor === 'export'
                      ? 'Export'
                      : 'Import'}{' '}
                · {relative(a.at)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  )
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded-md border border-line/80 bg-app/60 px-1.5 py-0.5 font-mono text-[10.5px] text-muted">
      {children}
    </kbd>
  )
}

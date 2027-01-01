import { useEffect, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import type { JobStatus, PostState, SocialPlatform, VideoState } from '@shared/publishing'
import { useCountUp } from '../Home/effects'
import { overdueLabel } from './format'
import { STATE_LABEL } from './labels'

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-5 flex animate-fade-up flex-wrap items-end gap-3">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>
        {sub && <p className="mt-1 text-muted">{sub}</p>}
      </div>
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

export function Card({
  title,
  action,
  children,
  className = '',
  testId,
}: {
  title?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
  testId?: string
}) {
  return (
    <section
      data-testid={testId}
      className={`glass rounded-xl border border-line/80 p-4 transition-colors hover:border-line ${className}`}
    >
      {(title || action) && (
        <div className="mb-3 flex items-center gap-2">
          {title && (
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted/80">{title}</h2>
          )}
          {action && <div className="ml-auto">{action}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

/** A number with a tinted icon tile, the way a dashboard leads. */
export function Stat({
  label,
  value,
  hint,
  tone,
  icon,
  iconTone,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  tone?: Tone
  icon?: ReactNode
  /** The icon tile's colour (default: the tone, or violet). */
  iconTone?: Tone
}) {
  return (
    <div className="glass animate-fade-up rounded-xl border border-line/80 p-3.5 transition-all hover:border-line hover:shadow-lg hover:shadow-shade/30">
      <div className="flex items-center gap-2.5">
        {icon && (
          <span
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${TONE_TILE[iconTone ?? tone ?? 'info']}`}
          >
            {icon}
          </span>
        )}
        <span className="truncate text-[12px] text-muted">{label}</span>
      </div>
      <div
        className={`mt-2.5 text-[24px] font-semibold tracking-tight tabular-nums ${tone ? TONE_TEXT[tone] : ''}`}
      >
        {typeof value === 'number' ? <CountUp value={value} /> : value}
      </div>
      {hint && <div className="mt-0.5 truncate text-[11px] text-muted">{hint}</div>}
    </div>
  )
}

export type Tone = 'ok' | 'info' | 'warn' | 'error' | 'muted' | 'live'

const TONE_TILE: Record<Tone, string> = {
  ok: 'bg-ok/15 text-ok',
  info: 'bg-accent/15 text-accent',
  warn: 'bg-warn/15 text-warn',
  error: 'bg-red-500/15 text-danger',
  muted: 'bg-fg/[0.06] text-muted',
  live: 'bg-info/15 text-info',
}

const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-ok',
  info: 'text-accent-fg',
  warn: 'text-warn',
  error: 'text-danger',
  muted: 'text-muted',
  live: 'text-info',
}

const TONE_BADGE: Record<Tone, string> = {
  ok: 'border-transparent bg-ok/15 text-ok',
  info: 'border-transparent bg-accent/15 text-accent-fg',
  warn: 'border-transparent bg-warn/15 text-warn',
  error: 'border-transparent bg-red-500/15 text-danger',
  muted: 'border-line/80 bg-fg/[0.04] text-muted',
  live: 'border-transparent bg-info/15 text-info',
}

export function Badge({
  tone = 'muted',
  children,
  title,
}: {
  tone?: Tone
  children: ReactNode
  title?: string
}) {
  return (
    <span
      title={title}
      className={`inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-[11px] font-medium ${TONE_BADGE[tone]}`}
    >
      {children}
    </span>
  )
}

const STATE_TONE: Record<string, Tone> = {
  NEW: 'muted',
  READY: 'info',
  HELD: 'warn',
  UPLOADING: 'info',
  FINISHING: 'info',
  UPLOADED: 'info',
  PUBLISHING: 'info',
  PROCESSING: 'info',
  SCHEDULED: 'info',
  PUBLISHED: 'live',
  DRAFT: 'muted',
  FAILED: 'error',
  SKIPPED: 'muted',
}

export function StateBadge({
  state,
  platform,
  overdue = false,
}: {
  state: VideoState | PostState
  platform?: SocialPlatform
  /** Its time passed without going live: says so instead of the state. */
  overdue?: boolean
}) {
  const late = overdue ? overdueLabel(state) : null
  return (
    <Badge tone={late ? 'warn' : (STATE_TONE[state] ?? 'muted')} title={late?.title}>
      {platform && <PlatformMark platform={platform} size={12} />}
      {late?.label ?? STATE_LABEL[state] ?? state}
    </Badge>
  )
}

const JOB_TONE: Record<JobStatus, Tone> = {
  queued: 'muted',
  running: 'info',
  succeeded: 'ok',
  failed: 'error',
  cancelled: 'muted',
  interrupted: 'warn',
}

export function JobBadge({ status }: { status: JobStatus }) {
  return (
    <Badge tone={JOB_TONE[status]}>
      {status === 'running' && <Loader2 size={11} className="animate-spin" />}
      {status}
    </Badge>
  )
}

/** Small platform marks (lucide has no brand icons). */
export function PlatformMark({ platform, size = 14 }: { platform: SocialPlatform; size?: number }) {
  return platform === 'facebook' ? (
    <span
      aria-label="Facebook"
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-[#1877f2] font-bold text-white"
      style={{ width: size, height: size, fontSize: size * 0.72, lineHeight: 1 }}
    >
      f
    </span>
  ) : (
    <span
      aria-label="Instagram"
      className="inline-flex shrink-0 items-center justify-center rounded-[30%] text-white"
      style={{
        width: size,
        height: size,
        background: 'radial-gradient(circle at 30% 107%, #fdf497 0%, #fd5949 45%, #d6249f 60%, #285AEB 90%)',
      }}
    >
      <span
        className="rounded-full border-[1.5px] border-white"
        style={{ width: size * 0.45, height: size * 0.45 }}
      />
    </span>
  )
}

/**
 * A file name that keeps its end in view when space runs short ("Long title…_part_09 (2).mp4"), so
 * parts of one video stay told apart. The full name is the tooltip.
 */
export function FileName({ name, className = '' }: { name: string; className?: string }) {
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const keep = Math.min(stem.length, 14)
  const head = stem.slice(0, stem.length - keep)
  const tail = name.slice(head.length)
  return (
    <span className={`flex min-w-0 whitespace-nowrap ${className}`} title={name}>
      <span className="truncate">{head}</span>
      <span className="shrink-0">{tail}</span>
    </span>
  )
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex animate-fade-up flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-panel/30 px-6 py-10 text-center">
      {icon && (
        <div className="mb-1 rounded-full bg-accent/10 p-3 text-accent ring-1 ring-accent/20">{icon}</div>
      )}
      <p className="text-[14px] font-semibold">{title}</p>
      {children && <div className="max-w-md text-muted">{children}</div>}
    </div>
  )
}

export function Spinner({ label }: { label?: string }) {
  return (
    <p className="flex items-center gap-2 text-muted">
      <Loader2 size={14} className="animate-spin" /> {label ?? 'Loading…'}
    </p>
  )
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-danger" role="alert">
      {children}
    </p>
  )
}

function CountUp({ value }: { value: number }) {
  return <>{useCountUp(value)}</>
}

export function Meter({ used, limit, label }: { used: number; limit: number; label: string }) {
  const target = limit ? Math.min(100, (used / limit) * 100) : 0
  // Fills from empty on first show, then follows the value smoothly (.meter-fill).
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  const pct = shown ? target : 0
  const tone = target >= 100 ? 'bg-danger' : target >= 80 ? 'bg-warn' : 'bg-brand-gradient'
  return (
    <div>
      <div className="mb-1 flex justify-between text-[12px]">
        <span className="text-muted">{label}</span>
        <span className="tabular-nums">
          <CountUp value={used} />/{limit}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-raised">
        <div className={`meter-fill h-full rounded-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

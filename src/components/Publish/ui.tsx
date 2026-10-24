import type { ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import type { JobStatus, PostState, SocialPlatform, VideoState } from '@shared/publishing'
import { STATE_LABEL } from './labels'

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-4 flex flex-wrap items-end gap-3">
      <div className="min-w-0">
        <h1 className="text-[20px] font-semibold tracking-tight">{title}</h1>
        {sub && <p className="mt-0.5 text-muted">{sub}</p>}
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
      className={`rounded-xl border border-line bg-panel/80 p-4 shadow-[0_1px_0_rgba(255,255,255,0.03)_inset] ${className}`}
    >
      {(title || action) && (
        <div className="mb-3 flex items-center gap-2">
          {title && (
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted">{title}</h2>
          )}
          {action && <div className="ml-auto">{action}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

export function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  tone?: Tone
}) {
  return (
    <div className="rounded-lg border border-line bg-app/60 px-3 py-2.5">
      <div className="text-[11px] uppercase tracking-wider text-faint">{label}</div>
      <div className={`mt-0.5 text-[22px] font-semibold tabular-nums ${tone ? TONE_TEXT[tone] : ''}`}>
        {value}
      </div>
      {hint && <div className="text-[11px] text-muted">{hint}</div>}
    </div>
  )
}

export type Tone = 'ok' | 'info' | 'warn' | 'error' | 'muted' | 'live'

const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-emerald-400',
  info: 'text-brand-azure',
  warn: 'text-warn',
  error: 'text-red-400',
  muted: 'text-muted',
  live: 'text-brand-teal',
}

const TONE_BADGE: Record<Tone, string> = {
  ok: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  info: 'border-brand-azure/30 bg-brand-azure/10 text-sky-300',
  warn: 'border-warn/30 bg-warn/10 text-warn',
  error: 'border-red-500/30 bg-red-500/10 text-red-300',
  muted: 'border-line bg-raised text-muted',
  live: 'border-brand-teal/30 bg-brand-teal/10 text-brand-teal',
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
}: {
  state: VideoState | PostState
  platform?: SocialPlatform
}) {
  return (
    <Badge tone={STATE_TONE[state] ?? 'muted'}>
      {platform && <PlatformMark platform={platform} size={12} />}
      {STATE_LABEL[state] ?? state}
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
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line px-6 py-10 text-center">
      {icon && <div className="text-faint">{icon}</div>}
      <p className="font-medium">{title}</p>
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
    <p className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-red-300" role="alert">
      {children}
    </p>
  )
}

export function Meter({ used, limit, label }: { used: number; limit: number; label: string }) {
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0
  const tone = pct >= 100 ? 'bg-red-400' : pct >= 80 ? 'bg-warn' : 'bg-brand-gradient'
  return (
    <div>
      <div className="mb-1 flex justify-between text-[12px]">
        <span className="text-muted">{label}</span>
        <span className="tabular-nums">
          {used}/{limit}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-raised">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

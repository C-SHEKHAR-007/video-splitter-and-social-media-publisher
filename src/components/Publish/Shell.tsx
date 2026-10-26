import { useEffect, useRef, useState } from 'react'
import { Clapperboard, House, ListChecks, Send } from 'lucide-react'
import { useExportStore } from '@/store/exportStore'
import { usePublishStore } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Progress } from './JobsScreen'
import { JobBadge, PlatformMark } from './ui'
import { relative } from './format'

/** Studio | Publish, in the header. Studio stays mounted while Publish is shown. */
export function ModeTabs() {
  const mode = usePublishStore((s) => s.mode)
  const setMode = usePublishStore((s) => s.setMode)
  const attention = usePublishStore(
    (s) => s.overview?.attention.filter((a) => a.severity === 'error').length ?? 0,
  )
  const tab = (active: boolean) =>
    `relative flex h-7 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition-colors ${
      active
        ? 'bg-accent/15 text-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_0_0_1px_rgba(139,92,246,0.35)]'
        : 'text-muted hover:bg-fg/5 hover:text-fg'
    }`
  return (
    <div
      role="tablist"
      aria-label="Mode"
      className="flex shrink-0 items-center gap-0.5 rounded-lg bg-app/60 p-0.5 ring-1 ring-line/70"
    >
      <button
        type="button"
        role="tab"
        data-testid="mode-home"
        aria-selected={mode === 'home'}
        title="Home: everything at a glance (Ctrl+1)"
        className={tab(mode === 'home')}
        onClick={() => {
          useUiStore.getState().setExportOpen(false)
          setMode('home')
        }}
      >
        <House
          size={14}
          className={mode === 'home' ? 'text-accent drop-shadow-[0_0_6px_rgba(139,92,246,0.7)]' : ''}
        />
        Home
      </button>
      <button
        type="button"
        role="tab"
        data-testid="mode-studio"
        aria-selected={mode === 'studio'}
        title="Edit and split videos (Ctrl+2)"
        className={tab(mode === 'studio')}
        onClick={() => setMode('studio')}
      >
        <Clapperboard
          size={14}
          className={mode === 'studio' ? 'text-accent drop-shadow-[0_0_6px_rgba(139,92,246,0.7)]' : ''}
        />
        Studio
      </button>
      <button
        type="button"
        role="tab"
        data-testid="mode-publish"
        aria-selected={mode === 'publish'}
        title="Post to Facebook and Instagram (Ctrl+3)"
        className={tab(mode === 'publish')}
        onClick={() => {
          // The export drawer belongs to Studio; a running export stays visible under Jobs.
          useUiStore.getState().setExportOpen(false)
          setMode('publish')
        }}
      >
        <Send
          size={14}
          className={mode === 'publish' ? 'text-accent drop-shadow-[0_0_6px_rgba(139,92,246,0.7)]' : ''}
        />
        Publish
        {attention > 0 && (
          <span
            className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-danger"
            title={`${attention} publishing problem(s)`}
          />
        )}
      </button>
    </div>
  )
}

/** Export runs and publishing jobs together, from the header on every screen. */
export function JobsMenu() {
  const [open, setOpen] = useState(false)
  const jobs = usePublishStore((s) => s.jobs)
  const queue = useExportStore((s) => s.queue)
  const ref = useRef<HTMLDivElement>(null)
  const active = jobs.filter((j) => j.status === 'running' || j.status === 'queued')
  const exporting = queue.running
  const count = active.length + (exporting ? 1 : 0)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const exportDone = queue.jobs.filter((j) => j.status === 'done').length
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        data-testid="jobs-dock"
        aria-label="Jobs"
        aria-expanded={open}
        title="Exports and publishing jobs"
        className={`relative flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] transition-colors hover:bg-raised ${
          open ? 'bg-raised text-fg' : 'text-muted hover:text-fg'
        }`}
        onClick={() => setOpen((o) => !o)}
      >
        <ListChecks size={16} className={count ? 'text-accent' : ''} />
        {count > 0 && (
          <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold leading-4 text-white shadow-[0_0_10px_rgba(139,92,246,0.6)]">
            {count}
          </span>
        )}
      </button>
      {open && (
        <div
          data-no-drag
          className="absolute right-0 top-10 z-50 w-96 animate-fade-up rounded-xl border border-line/80 bg-panel/95 p-2 shadow-2xl shadow-shade/50 backdrop-blur-xl"
          data-testid="jobs-dock-panel"
        >
          <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
            Running and recent
          </p>
          {queue.jobs.length > 0 && (
            <button
              type="button"
              className="block w-full rounded-lg px-2 py-2 text-left hover:bg-fg/5"
              onClick={() => {
                setOpen(false)
                usePublishStore.getState().setMode('studio')
                useUiStore.getState().setExportOpen(true)
              }}
            >
              <span className="flex items-center gap-2">
                <Clapperboard size={14} className="text-accent" />
                <span className="flex-1">Export {exporting ? 'running' : 'finished'}</span>
                <span className="text-[12px] text-muted">
                  {exportDone}/{queue.jobs.length} parts
                </span>
              </span>
            </button>
          )}
          {jobs.slice(0, 8).map((j) => (
            <button
              key={j.id}
              type="button"
              className="block w-full rounded-lg px-2 py-2 text-left hover:bg-fg/5"
              onClick={() => {
                setOpen(false)
                usePublishStore.getState().openJob(j.id)
              }}
            >
              <span className="mb-1 flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{j.title}</span>
                <JobBadge status={j.status} />
              </span>
              {(j.status === 'running' || j.status === 'queued') && <Progress job={j} />}
              {j.status !== 'running' && j.status !== 'queued' && (
                <span className="text-[11px] text-faint">{relative(j.finishedAt ?? j.createdAt)}</span>
              )}
            </button>
          ))}
          {jobs.length === 0 && queue.jobs.length === 0 && (
            <p className="px-2 py-2 text-muted">Nothing yet.</p>
          )}
          <button
            type="button"
            className="mt-1 w-full rounded-lg px-2 py-1.5 text-left text-[12px] text-accent hover:bg-fg/5"
            onClick={() => {
              setOpen(false)
              usePublishStore.getState().go('jobs')
            }}
          >
            All jobs →
          </button>
        </div>
      )}
    </div>
  )
}

/** The live status strip: next post, today's uploads, Instagram, background state. */
export function StatusStrip({ compact = false }: { compact?: boolean }) {
  const o = usePublishStore((s) => s.overview)
  const scheduler = usePublishStore((s) => s.scheduler)
  const go = usePublishStore((s) => s.go)
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])
  if (!o) return null
  const next = o.next[0]
  const paused = o.paused.facebook || o.paused.instagram
  const label = paused ? 'Paused' : scheduler?.paused ? 'Background off' : 'Publishing'
  return (
    <button
      type="button"
      data-testid="status-strip"
      onClick={() => {
        useUiStore.getState().setExportOpen(false)
        go('home')
      }}
      title={`${label}${next ? ` · next post ${relative(next.at)}` : ''} · open Publish`}
      className={`flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border border-line/80 bg-panel/60 text-[12px] text-muted shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-accent/40 hover:text-fg ${
        compact ? 'gap-2 px-2.5 max-[1535px]:w-8 max-[1535px]:justify-center max-[1535px]:px-0' : 'gap-3 px-3'
      }`}
    >
      <span className="flex items-center gap-1.5">
        <span
          className={`status-dot ${
            paused || scheduler?.lastError
              ? 'text-danger'
              : scheduler?.paused
                ? 'text-warn'
                : scheduler?.running
                  ? 'text-ok'
                  : 'text-faint'
          }`}
          data-live={
            !paused && !scheduler?.lastError && !scheduler?.paused && scheduler?.running ? 'true' : undefined
          }
        />
        {/* Studio's header is busy: below 1536 px its pill is just the dot (the tooltip says the rest). */}
        <span className={compact ? 'hidden min-[1536px]:inline' : ''}>{label}</span>
      </span>
      {next && !compact && (
        <span className="flex items-center gap-1">
          <PlatformMark platform={next.platform} size={12} /> next {relative(next.at)}
        </span>
      )}
      {!compact && (
        <>
          <span className="tabular-nums" title="Facebook uploads in the last 24 h">
            ↑ {o.quotas.uploads.used}/{o.quotas.uploads.limit}
          </span>
          <span className="flex items-center gap-1 tabular-nums" title="Instagram posts in the last 24 h">
            <PlatformMark platform="instagram" size={11} /> {o.quotas.instagram.used}/
            {o.quotas.instagram.limit}
          </span>
        </>
      )}
    </button>
  )
}

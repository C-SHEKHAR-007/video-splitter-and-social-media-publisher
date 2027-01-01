import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  FolderOpen,
  Loader2,
  RotateCcw,
  TriangleAlert,
  X,
  XCircle,
} from 'lucide-react'
import { MAX_ATTEMPTS, type Encoder, type JobState } from '@shared/export'
import { DEFAULT_EXPORT_SETTINGS, OUTPUT_SCALES, type ExportSettings } from '@/models/export'
import { outputSize } from '@/layout/computeLayout'
import { platform } from '@/platform'
import { retryRun, runExport } from '@/services/exportActions'
import { planJobs, usableEncoder } from '@/services/exportService'
import { formatFilename } from '@/services/filename'
import { computeParts, includedCount } from '@/services/parts'
import { runPreflight, estimateBytes, formatBytes, type Check } from '@/services/preflight'
import { useDocumentStore } from '@/store/documentStore'
import { useEditorStore } from '@/store/editorStore'
import { useExportStore } from '@/store/exportStore'
import { useUiStore } from '@/store/uiStore'
import { useEscape } from '@/hooks/useEscape'
import { useWorkspaceStore } from '@/store/workspaceStore'
import { formatClock, formatDuration, fpsValue } from '@/utils/time'
import { Segmented, Select, Toggle } from '../ui/controls'
import { AfterExportSection } from './AfterExport'
import { FastSplitStatus } from './FastSplitStatus'
import { useFastSplitErrors } from './useFastSplitErrors'

const ENCODER_LABEL: Record<Encoder, string> = {
  libx264: 'x264 (CPU)',
  h264_nvenc: 'NVIDIA NVENC (GPU)',
  h264_vaapi: 'VAAPI (GPU)',
}

export function ExportDrawer() {
  const open = useUiStore((s) => s.exportOpen)
  const setOpen = useUiStore((s) => s.setExportOpen)
  const project = useEditorStore((s) => s.project)
  const setExportSettings = useEditorStore((s) => s.setExportSettings)
  const queue = useExportStore((s) => s.queue)
  const preparing = useExportStore((s) => s.preparing)
  const [encoders, setEncoders] = useState<Encoder[] | null>(null)
  const [checks, setChecks] = useState<Check[] | null>(null)
  const [deselected, setDeselected] = useState<Set<number>>(new Set())
  const settings = project.export
  useEscape(() => setOpen(false), open)
  const out = outputSize(project)
  const fast = settings.mode === 'copy'
  const fastErrors = useFastSplitErrors()
  const source = project.source
  const projectDir = useDocumentStore((s) => s.projectDir)
  const workspaceRoot = useWorkspaceStore((s) => s.root)

  const parts = useMemo(
    () => (source ? computeParts(project.splits, source.frameCount, source.fps, project.partMeta) : []),
    [source, project.splits, project.partMeta],
  )
  const selected = parts.filter((p) => !p.excluded && !deselected.has(p.startFrame)).map((p) => p.index)
  const selectedKey = selected.join(',')
  const jobs = useMemo(
    () => planJobs(project, selectedKey ? selectedKey.split(',').map(Number) : []),
    [project, selectedKey],
  )
  const fileNames = new Map(planJobs(project).map((j) => [j.part.index, j.fileName]))

  const [speeds, setSpeeds] = useState<Partial<Record<Encoder, number>>>({})
  useEffect(() => {
    if (!open) return
    void platform.encoders().then(setEncoders)
    void platform.encoderSpeeds().then(setSpeeds)
  }, [open])

  // Re-run pre-flight when anything relevant changes.
  useEffect(() => {
    if (!open) return
    let live = true
    const timer = setTimeout(async () => {
      // Parts go into the project's folder (created on the first export if needed).
      const dir = projectDir ?? workspaceRoot
      const info = projectDir ? await platform.outputInfo(projectDir).catch(() => null) : null
      const result = await runPreflight(project, jobs, { dir, info })
      if (live) setChecks(result)
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [open, project, jobs, projectDir, workspaceRoot])

  if (!open) return null
  const errors = [...(checks ?? []).filter((c) => c.level === 'error'), ...(fast ? fastErrors : [])]
  const set = (patch: Partial<ExportSettings>) => setExportSettings(patch)
  const encoder = usableEncoder(settings.encoder, encoders ?? [settings.encoder])
  const busy = queue.running || preparing !== null
  const seconds = jobs.reduce((t, j) => t + j.part.duration, 0)
  const exampleName =
    jobs[0]?.fileName ??
    formatFilename(settings.filenamePattern, { name: project.name, n: 1, total: 1, part: 'Part 1' })

  return (
    <div
      className="fixed inset-0 z-40"
      data-testid="export-drawer"
      role="dialog"
      aria-modal="true"
      aria-label="Export"
    >
      <div
        data-testid="export-drawer-backdrop"
        className="absolute inset-0 animate-overlay-in bg-scrim/50 backdrop-blur-[2px]"
        onClick={() => setOpen(false)}
      />
      <aside className="absolute bottom-0 right-0 top-0 flex w-[480px] animate-drawer-in flex-col border-l border-line/80 bg-panel/95 shadow-2xl shadow-shade/60 backdrop-blur-xl">
        <header className="flex h-12 items-center gap-2 border-b border-line px-4">
          <h2 className="text-[15px] font-semibold">Export</h2>
          <span className="text-faint">
            {source ? `${includedCount(parts)} of ${parts.length} parts included` : ''}
          </span>
          <button
            type="button"
            aria-label="Close export"
            className="ml-auto text-muted hover:text-fg"
            onClick={() => setOpen(false)}
          >
            <X size={16} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {queue.jobs.length > 0 && <QueueView />}

          <Section title="Parts">
            {!source ? (
              <p className="text-faint">Import a video first.</p>
            ) : (
              <>
                <div className="mb-1.5 flex gap-3 text-[12px]">
                  <button
                    type="button"
                    className="text-muted hover:text-fg"
                    onClick={() => setDeselected(new Set())}
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    className="text-muted hover:text-fg"
                    onClick={() => setDeselected(new Set(parts.map((p) => p.startFrame)))}
                  >
                    Select none
                  </button>
                </div>
                <ul className="space-y-0.5" data-testid="export-part-list">
                  {parts.map((p) => {
                    const checked = !p.excluded && !deselected.has(p.startFrame)
                    return (
                      <li
                        key={p.startFrame}
                        className={`flex items-center gap-2 rounded px-1.5 py-1 ${p.excluded ? 'opacity-50' : 'hover:bg-raised'}`}
                      >
                        <input
                          type="checkbox"
                          data-testid="export-part-check"
                          className="accent-accent"
                          disabled={p.excluded}
                          checked={checked}
                          onChange={() =>
                            setDeselected((d) => {
                              const next = new Set(d)
                              if (next.has(p.startFrame)) next.delete(p.startFrame)
                              else next.add(p.startFrame)
                              return next
                            })
                          }
                        />
                        <span className="w-20 truncate">{p.name}</span>
                        <span className="w-24 font-mono text-[11px] text-muted">
                          {formatClock(p.start)}–{formatClock(p.end)}
                        </span>
                        <span
                          className="min-w-0 flex-1 truncate font-mono text-[11px] text-faint"
                          data-testid="export-file-name"
                        >
                          {p.excluded ? 'excluded' : fileNames.get(p.index)}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </>
            )}
          </Section>

          <Section title="Settings">
            <Field label="Mode">
              <div className="w-full">
                <Segmented
                  value={settings.mode}
                  onChange={(mode) => set({ mode })}
                  options={[
                    {
                      value: 'reencode',
                      label: 'Re-encode',
                      title: 'Applies your canvas, video position and layers; cuts on any frame',
                    },
                    {
                      value: 'copy',
                      label: 'Fast split',
                      title:
                        'Copies the video untouched: seconds instead of minutes, original quality, cuts on keyframes',
                    },
                  ]}
                />
                <p className="mt-1 text-[11px] text-faint" data-testid="mode-hint">
                  {fast
                    ? 'Copies the original video and audio without re-encoding: finishes in seconds at full original quality. Cuts must be on keyframes.'
                    : 'Renders every part with your canvas, video position and layers. Cuts can be on any frame.'}
                </p>
              </div>
            </Field>
            {fast ? (
              <FastSplitStatus />
            ) : (
              <>
                <Field label="Size">
                  <div className="w-full">
                    <Segmented
                      value={String(
                        OUTPUT_SCALES.find((o) => Math.abs(o.value - settings.outputScale) < 1e-6)?.value ??
                          1,
                      )}
                      onChange={(v) => set({ outputScale: Number(v) })}
                      options={OUTPUT_SCALES.map((o) => ({ value: String(o.value), label: o.label }))}
                    />
                    <p className="mt-1 font-mono text-[11px] text-faint" data-testid="output-size">
                      {out.width} × {out.height}
                      {settings.outputScale === 1 ? ' (canvas size)' : ''}
                    </p>
                  </div>
                </Field>
                <Field label="Frame rate">
                  <Segmented
                    value={String(settings.fps) as 'source' | '30' | '60'}
                    onChange={(v) => set({ fps: v === 'source' ? 'source' : (Number(v) as 30 | 60) })}
                    options={[
                      {
                        value: 'source',
                        label: source ? `Source (${Number(fpsValue(source.fps).toFixed(2))})` : 'Source',
                      },
                      { value: '30', label: '30' },
                      { value: '60', label: '60' },
                    ]}
                  />
                </Field>
                <Field label="Quality">
                  <Segmented
                    value={settings.quality}
                    onChange={(quality) => set({ quality })}
                    options={[
                      { value: 'fast', label: 'Fast' },
                      { value: 'balanced', label: 'Balanced' },
                      { value: 'high', label: 'High' },
                    ]}
                  />
                </Field>
                <Field label="Encoder">
                  <div className="w-full">
                    <Select
                      label="Encoder"
                      testId="encoder-select"
                      value={encoder}
                      options={(encoders ?? [encoder]).map((e) => ({
                        value: e,
                        label: speeds[e] ? `${ENCODER_LABEL[e]} · ${speeds[e]}× realtime` : ENCODER_LABEL[e],
                      }))}
                      onChange={(next) => set({ encoder: next })}
                    />
                    {encoder !== settings.encoder && (
                      <p className="mt-1 text-[11px] text-faint" data-testid="encoder-fallback">
                        {ENCODER_LABEL[settings.encoder]} isn’t available here, so the CPU is used.
                      </p>
                    )}
                  </div>
                </Field>
              </>
            )}
            <Field label="Audio">
              <div className="flex gap-4">
                <Toggle
                  label="Include audio"
                  testId="include-audio"
                  checked={settings.includeAudio}
                  onChange={(includeAudio) => set({ includeAudio })}
                />
                {!fast && (
                  <Toggle
                    label="10 ms fades"
                    checked={settings.audioFades}
                    onChange={(audioFades) => set({ audioFades })}
                  />
                )}
              </div>
            </Field>
            <Field label="File names">
              <div className="w-full">
                <input
                  data-testid="filename-pattern"
                  value={settings.filenamePattern}
                  onChange={(e) => set({ filenamePattern: e.target.value })}
                  onBlur={() => {
                    if (!settings.filenamePattern.trim())
                      set({ filenamePattern: DEFAULT_EXPORT_SETTINGS.filenamePattern })
                  }}
                  className="h-7 w-full rounded-md border border-line bg-app px-2 font-mono text-[12px] focus:border-faint focus:outline-none"
                />
                <p className="mt-1 truncate font-mono text-[11px] text-faint" data-testid="filename-preview">
                  {exampleName}
                </p>
                <p className="text-[11px] text-faint">Tokens: {'{name} {n} {n:02} {total} {part}'}</p>
              </div>
            </Field>
          </Section>

          <Section title="Saved to">
            <div className="flex items-center gap-2">
              <span
                className="min-w-0 flex-1 truncate font-mono text-[12px]"
                data-testid="output-dir"
                title={projectDir ? `${projectDir}/exports` : ''}
              >
                {projectDir ? `…/${projectDir.split('/').pop()}/exports/` : 'The project folder'}
                <span className="text-faint">‹date and time›/</span>
              </span>
              {projectDir && (
                <button
                  type="button"
                  aria-label="Open the project folder"
                  title="Open the project folder"
                  className="h-7 rounded-md border border-line bg-raised px-2"
                  onClick={() => void platform.openFolder(projectDir)}
                >
                  <FolderOpen size={14} />
                </button>
              )}
            </div>
            <p className="mt-1 text-[11px] text-faint">
              Every export gets its own folder, so earlier exports are never overwritten.
            </p>
          </Section>

          {source && <AfterExportSection jobs={jobs} totalParts={includedCount(parts)} />}

          <Section title="Checks">
            {checks === null ? (
              <p className="flex items-center gap-2 text-muted">
                <Loader2 size={14} className="animate-spin" /> Checking…
              </p>
            ) : checks.length === 0 ? (
              <p className="flex items-center gap-2 text-ok" data-testid="checks-ok">
                <CheckCircle2 size={14} /> Ready to export
              </p>
            ) : (
              <ul className="space-y-1.5" data-testid="checks">
                {checks.map((c) => (
                  <li
                    key={c.id}
                    data-level={c.level}
                    className={`flex gap-2 ${c.level === 'error' ? 'text-danger' : 'text-warn'}`}
                  >
                    {c.level === 'error' ? (
                      <AlertCircle size={14} className="mt-0.5 shrink-0" />
                    ) : (
                      <TriangleAlert size={14} className="mt-0.5 shrink-0" />
                    )}
                    <span>{c.message}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>

        <footer className="flex items-center gap-3 border-t border-line px-4 py-3">
          {checks !== null && errors.length > 0 ? (
            // Why Export is off, right by the button (the full list is under Checks).
            <span
              className="min-w-0 flex-1 truncate text-[12px] text-danger"
              data-testid="export-blocker"
              title={errors.map((e) => (typeof e === 'string' ? e : e.message)).join('\n')}
            >
              {typeof errors[0] === 'string' ? errors[0] : errors[0]!.message}
              {errors.length > 1 ? ` (+${errors.length - 1} more under Checks)` : ''}
            </span>
          ) : null}
          <span
            className={`text-[12px] text-faint ${checks !== null && errors.length > 0 ? 'hidden' : ''}`}
            data-testid="export-estimate"
          >
            {jobs.length
              ? `${formatDuration(seconds)} of video · ≈ ${formatBytes(
                  fast && source
                    ? (source.sizeBytes * seconds) / source.duration
                    : estimateBytes(
                        settings,
                        seconds,
                        project.canvas,
                        source ? source.fps.num / source.fps.den : undefined,
                      ),
                )}${fast ? ' · no re-encoding' : ''}${
                  !fast && speeds[encoder]
                    ? ` · about ${formatDuration(seconds / ((speeds[encoder]! * (1080 * 1920)) / Math.max(1, out.width * out.height)))}`
                    : ''
                }`
              : ''}
          </span>
          <button
            type="button"
            data-testid="export-start"
            disabled={busy || errors.length > 0 || checks === null || jobs.length === 0}
            onClick={() => void runExport(jobs)}
            className="bg-brand-gradient ml-auto h-9 rounded-md px-4 font-medium text-white shadow-[0_2px_12px_rgba(39,110,253,0.35)] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {preparing ??
              (queue.running ? 'Exporting…' : `Export ${jobs.length} part${jobs.length === 1 ? '' : 's'}`)}
          </button>
        </footer>
      </aside>
    </div>
  )
}

function QueueView() {
  const queue = useExportStore((s) => s.queue)
  const lastError = useExportStore((s) => s.lastError)
  const total = queue.jobs.reduce((t, j) => t + j.durationSec, 0)
  const done = queue.jobs.reduce((t, j) => t + j.durationSec * (j.status === 'done' ? 1 : j.progress), 0)
  const overall = total ? done / total : 0
  const rendering = queue.jobs.find((j) => j.status === 'rendering')
  // Speed from the running job (seconds of video per second) → ETA for everything left.
  const speed =
    rendering && rendering.etaSeconds
      ? ((1 - rendering.progress) * rendering.durationSec) / rendering.etaSeconds
      : null
  const remaining = queue.jobs.reduce(
    (t, j) =>
      t +
      (j.status === 'waiting'
        ? j.durationSec
        : j.status === 'rendering'
          ? (1 - j.progress) * j.durationSec
          : 0),
    0,
  )
  const eta = speed ? remaining / speed : null
  const retryable = queue.jobs.filter((j) => j.status === 'error' || j.status === 'cancelled')
  const counts = {
    done: queue.jobs.filter((j) => j.status === 'done').length,
    failed: queue.jobs.filter((j) => j.status === 'error').length,
  }

  return (
    <Section title={queue.running ? 'Exporting' : 'Last export'}>
      <div className="mb-2" data-testid="queue-overall" data-progress={overall}>
        <div className="mb-1 flex justify-between text-[12px]">
          <span>
            {queue.running
              ? `${counts.done} of ${queue.jobs.length} done`
              : `${counts.done} of ${queue.jobs.length} exported${counts.failed ? ` · ${counts.failed} failed` : ''}`}
          </span>
          <span className="text-faint">
            {queue.running && eta !== null ? `about ${formatDuration(eta)} left` : ''}
          </span>
        </div>
        <Bar value={overall} />
      </div>
      <ul className="space-y-1.5" data-testid="queue-jobs">
        {queue.jobs.map((j) => (
          <JobRow key={j.id} job={j} batchId={queue.batchId!} />
        ))}
      </ul>
      <div className="mt-3 flex gap-2">
        {queue.running ? (
          <button
            type="button"
            data-testid="cancel-all"
            className="h-7 rounded-md border border-line bg-raised px-2 text-[12px]"
            onClick={() => void platform.cancelExport(queue.batchId!)}
          >
            Cancel all
          </button>
        ) : (
          <>
            {queue.runDir && (
              <button
                type="button"
                data-testid="open-output"
                className="flex h-7 items-center gap-1.5 rounded-md border border-line bg-raised px-2 text-[12px]"
                onClick={() => void platform.openFolder(queue.runDir!)}
              >
                <FolderOpen size={13} /> Open folder
              </button>
            )}
            {retryable.length > 0 && queue.runDir && (
              <button
                type="button"
                data-testid="retry-failed"
                title="Re-run these parts exactly as they were exported (same frames, names and design)"
                className="flex h-7 items-center gap-1.5 rounded-md border border-line bg-raised px-2 text-[12px]"
                onClick={() => void retryRun(queue.runDir!)}
              >
                <RotateCcw size={13} /> Retry {retryable.length} part{retryable.length === 1 ? '' : 's'}
              </button>
            )}
          </>
        )}
      </div>
      {lastError && <p className="mt-2 text-danger">{lastError}</p>}
    </Section>
  )
}

function JobRow({ job, batchId }: { job: JobState; batchId: string }) {
  const [showError, setShowError] = useState(false)
  const icon =
    job.status === 'done' ? (
      <CheckCircle2 size={13} className="text-ok" />
    ) : job.status === 'error' ? (
      <XCircle size={13} className="text-danger" />
    ) : job.status === 'rendering' ? (
      <Loader2 size={13} className="animate-spin text-accent" />
    ) : (
      <span className="h-[13px] w-[13px] rounded-full border border-faint" />
    )
  return (
    <li data-testid="queue-job" data-status={job.status}>
      <div className="flex items-center gap-2 text-[12px]">
        {icon}
        <span className="w-20 truncate">{job.label}</span>
        <div className="flex-1">
          <Bar
            value={job.status === 'done' ? 1 : job.progress}
            dim={job.status === 'cancelled' || job.status === 'error'}
          />
        </div>
        <span className="w-16 text-right text-faint" data-testid="job-attempt" data-attempt={job.attempt}>
          {job.status === 'rendering' && job.attempt > 1
            ? `try ${job.attempt}/${MAX_ATTEMPTS}`
            : job.status === 'rendering'
              ? job.etaSeconds !== null
                ? `${Math.round(job.progress * 100)}% · ${Math.ceil(job.etaSeconds)}s`
                : `${Math.round(job.progress * 100)}%`
              : job.status}
        </span>
        {(job.status === 'waiting' || job.status === 'rendering') && (
          <button
            type="button"
            aria-label={`Cancel ${job.label}`}
            className="text-muted hover:text-fg"
            onClick={() => void platform.cancelExport(batchId, job.id)}
          >
            <X size={13} />
          </button>
        )}
        {job.status === 'error' && (
          <button
            type="button"
            className="text-[11px] text-danger underline"
            onClick={() => setShowError((s) => !s)}
          >
            details
          </button>
        )}
      </div>
      {showError && job.error && (
        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-app p-2 text-[11px] text-danger">
          {job.error}
        </pre>
      )}
    </li>
  )
}

function Bar({ value, dim }: { value: number; dim?: boolean }) {
  return (
    <div className="h-1.5 overflow-hidden rounded bg-app">
      <div
        className={`h-full transition-[width] ${dim ? 'bg-faint' : 'bg-brand-gradient'}`}
        style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }}
      />
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-3">
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">{title}</h3>
      {children}
    </section>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mb-2.5 grid grid-cols-[88px_1fr] items-start gap-2">
      <span className="pt-1 text-muted">{label}</span>
      <div className="flex min-w-0">{children}</div>
    </div>
  )
}

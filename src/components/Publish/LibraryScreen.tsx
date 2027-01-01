import { useMemo, useState, type ReactNode } from 'react'
import {
  CalendarClock,
  ClipboardCheck,
  FileDown,
  FileUp,
  FolderSearch,
  MoveHorizontal,
  Plus,
  RefreshCw,
  ScanSearch,
  RotateCcw,
  Send,
  SkipForward,
  Tags,
  Trash2,
  X,
} from 'lucide-react'
import { type VideoFilter, type VideoState, type VideoSummary } from '@shared/publishing'
import { platform } from '@/platform'
import { askChoice, askConfirm } from '@/store/confirmStore'
import {
  act,
  durationLimitLabel,
  errorText,
  pub,
  useInstagramMaxSeconds,
  usePublishStore,
  useVideoList,
} from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { useThumbnail } from '@/hooks/useThumbnail'
import { Button } from '../ui/Button'
import { NotSetUp } from './HomeScreen'
import { AutoScheduleDialog, BulkEditDialog, CsvImportDialog, PublishPlanDialog } from './dialogs'
import { ShiftTimesDialog } from './SeriesDialogs'
import { notifyUndo, snapshotPlans } from './undo'
import { Badge, Empty, ErrorNote, PageHeader, PlatformMark, Spinner, StateBadge } from './ui'
import { inputClass, instagramPlanText, relative, when } from './format'
import { retryMany, retryOne, settleDeleted } from './retry'

const QUEUE_STATES: VideoState[] = ['NEW', 'READY', 'HELD', 'FAILED', 'UPLOADING', 'FINISHING', 'PROCESSING']

/** Rows shown at first, and added by "Show more". */
const PAGE = 200

type Dialog = 'plan' | 'schedule' | 'bulk' | 'csv' | 'shift'

export function LibraryScreen({ mode }: { mode: 'queue' | 'library' }) {
  const setUp = usePublishStore((s) => s.overview?.setUp ?? false)
  const notify = useUiStore((s) => s.notify)
  const [q, setQ] = useState('')
  const [state, setState] = useState<VideoState | ''>('')
  const [ig, setIg] = useState<NonNullable<VideoFilter['instagram']>>('any')
  const [target, setTarget] = useState<NonNullable<VideoFilter['target']> | ''>('')
  const [project, setProject] = useState('')
  const openJob = usePublishStore((s) => s.openJob)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  // With the videos chosen when it opened: rows leave the list while it is open (sent, retimed), and an
  // empty selection would turn into "every video".
  const [dialog, setDialog] = useState<{ kind: Dialog; ids: number[] } | null>(null)
  const [sendIds, setSendIds] = useState<number[] | null>(null)
  // From Home's "Show": just those videos, already selected so the bulk actions apply to them.
  const focus = usePublishStore((s) => (mode === 'queue' ? s.focus : null))
  const clearFocus = usePublishStore((s) => s.clearFocus)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const key = focus ? focus.ids.join(',') : null
  if (key !== focusKey) {
    setFocusKey(key)
    setSelected(new Set(focus?.ids ?? []))
  }

  const filter: VideoFilter = focus
    ? { ids: focus.ids }
    : {
        ...(q ? { q } : {}),
        ...(state ? { states: [state] } : mode === 'queue' ? { states: QUEUE_STATES } : {}),
        ...(ig !== 'any' ? { instagram: ig } : {}),
        ...(target ? { target } : {}),
        ...(project ? { project } : {}),
      }
  // How many rows to show; a new filter starts from the top again.
  const filterKey = JSON.stringify(filter)
  const [shown, setShown] = useState({ filterKey, wanted: PAGE })
  const wanted = shown.filterKey === filterKey ? shown.wanted : PAGE
  const { data, error, loading } = useVideoList({ filter, wanted })
  const items = useMemo(() => data?.items ?? [], [data])
  const groups = useMemo(
    () => (mode === 'queue' ? groupByRun(items) : [{ key: 'all', title: null, items }]),
    [items, mode],
  )
  const ids = [...selected].filter((id) => items.some((v) => v.id === id))
  const projects = data?.projects ?? []
  const openDialog = (kind: Dialog) => setDialog({ kind, ids })
  const closeDialog = () => setDialog(null)
  const startJob = (p: Promise<{ jobId: string }>) => void act(p).then((r) => r && openJob(r.jobId))

  const toggle = (id: number) =>
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <div data-testid={`publish-${mode}`}>
      <PageHeader
        title={mode === 'queue' ? 'Queue' : 'Library'}
        sub={
          mode === 'queue'
            ? 'Parts and videos waiting to post, grouped by project and export run.'
            : 'Everything the publisher knows about.'
        }
        actions={
          <>
            {mode === 'library' && (
              <>
                <Button
                  icon={<Plus size={14} />}
                  data-testid="add-videos"
                  onClick={async () => {
                    const paths = await platform.publishing.pickVideos()
                    if (!paths.length) return
                    const answer = await askChoice({
                      title: `Add ${paths.length} video(s)`,
                      message:
                        'Copy them into the workspace (library/), so moving or deleting the originals can’t break publishing, or use them where they are?',
                      confirmLabel: 'Copy into the workspace',
                      altLabel: 'Use where they are',
                    })
                    if (answer === 'cancel') return
                    startJob(pub('addVideos', { paths, copy: answer === 'ok' }))
                  }}
                >
                  Add videos
                </Button>
                <Button
                  icon={<FolderSearch size={14} />}
                  onClick={async () => {
                    const dir = await platform.publishing.pickFolder('Scan a folder for videos')
                    if (dir) startJob(pub('scanFolder', { dir }))
                  }}
                >
                  Scan folder
                </Button>
                <Button
                  icon={<FileDown size={14} />}
                  title="Export the library as a spreadsheet (edit captions and times in bulk)"
                  onClick={async () => {
                    const r = await act(pub('exportCsv', { all: true }))
                    if (!r) return
                    const path = await platform.publishing.saveCsv(r.csv)
                    if (path) notify(`Saved ${path}`)
                  }}
                >
                  CSV
                </Button>
                <Button icon={<FileUp size={14} />} onClick={() => openDialog('csv')}>
                  Import CSV
                </Button>
              </>
            )}
            {mode === 'queue' && (
              <Button
                icon={<RefreshCw size={14} />}
                title="Ask Facebook about uploads still processing and posts whose time has passed"
                data-testid="reconcile"
                disabled={!setUp}
                onClick={() => startJob(pub('reconcile', {}))}
              >
                Check with Facebook
              </Button>
            )}
            <Button
              icon={<CalendarClock size={14} />}
              onClick={() => openDialog('schedule')}
              disabled={!setUp}
            >
              Auto-schedule
            </Button>
            <Button
              variant="primary"
              data-testid="open-publish-plan"
              icon={<Send size={14} />}
              disabled={!setUp}
              onClick={() => openDialog('plan')}
            >
              Publish plan
            </Button>
          </>
        }
      />

      {!setUp && mode === 'queue' && items.length === 0 && <NotSetUp />}

      {focus && (
        <div
          className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-[12px]"
          data-testid="queue-focus"
        >
          <span>
            Showing <span className="font-semibold">{focus.label}</span> ({focus.ids.length}), selected: the
            actions below apply to them.
          </span>
          <Button className="ml-auto" data-testid="queue-focus-clear" onClick={clearFocus}>
            Show everything
          </Button>
        </div>
      )}

      <div className={`mb-3 flex flex-wrap items-center gap-2 ${focus ? 'hidden' : ''}`}>
        <input
          className={`${inputClass} w-64`}
          placeholder="Search file, caption, project…"
          aria-label="Search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          aria-label="Facebook state"
          className={inputClass}
          value={state}
          onChange={(e) => setState(e.target.value as VideoState | '')}
        >
          <option value="">{mode === 'queue' ? 'Waiting (any)' : 'Any state'}</option>
          {(
            [
              'NEW',
              'READY',
              'HELD',
              'SCHEDULED',
              'PROCESSING',
              'PUBLISHED',
              'DRAFT',
              'FAILED',
              'SKIPPED',
            ] as const
          ).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          aria-label="Instagram"
          className={inputClass}
          value={ig}
          onChange={(e) => setIg(e.target.value as typeof ig)}
        >
          <option value="any">Instagram: any</option>
          <option value="planned">Instagram: planned</option>
          <option value="published">Instagram: live</option>
          <option value="failed">Instagram: failed</option>
          <option value="none">Instagram: not planned</option>
        </select>
        <select
          aria-label="Kind"
          data-testid="filter-target"
          className={inputClass}
          value={target}
          onChange={(e) => setTarget(e.target.value as typeof target)}
        >
          <option value="">Reels and Page videos</option>
          <option value="REEL">Reels</option>
          <option value="VIDEO">Page videos</option>
        </select>
        {projects.length > 0 && (
          <select
            aria-label="Project"
            data-testid="filter-project"
            className={`${inputClass} max-w-52`}
            value={project}
            onChange={(e) => setProject(e.target.value)}
          >
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p} value={p}>
                {p.replace(/^projects\//, '')}
              </option>
            ))}
          </select>
        )}
        <span className="ml-auto text-[12px] text-muted">
          {data ? `${data.total} video(s)` : ''} {loading && data ? '· refreshing' : ''}
        </span>
      </div>

      {ids.length > 0 && (
        <div
          className="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-accent/40 bg-panel/90 px-3 py-2 shadow-lg shadow-shade/40 backdrop-blur-xl"
          data-testid="bulk-bar"
        >
          <span className="font-medium">{ids.length} selected</span>
          <Button icon={<Tags size={14} />} onClick={() => openDialog('bulk')}>
            Caption & platforms
          </Button>
          <Button icon={<CalendarClock size={14} />} onClick={() => openDialog('schedule')}>
            Schedule
          </Button>
          <Button
            icon={<PlatformMark platform="instagram" size={13} />}
            onClick={() =>
              void act(pub('instagramPlan', { offsetMinutes: 0, ids, apply: true }), instagramPlanText)
            }
          >
            Instagram = Facebook times
          </Button>
          <Button
            icon={<MoveHorizontal size={14} />}
            data-testid="bulk-shift"
            title="Move the times of the chosen posts not yet sent, keeping their order"
            onClick={() => openDialog('shift')}
          >
            Shift times
          </Button>
          <Button
            icon={<X size={14} />}
            title="Remove the Facebook times of the chosen videos that aren’t sent yet"
            data-testid="bulk-clear-times"
            onClick={async () => {
              if (
                await askConfirm({
                  title: `Clear the Facebook times of ${ids.length} video(s)?`,
                  message:
                    'Their planned times are removed (posts already sent to Facebook keep theirs). You can undo it right after.',
                  confirmLabel: 'Clear times',
                  tone: 'danger',
                })
              )
                try {
                  const before = await snapshotPlans(ids)
                  const r = await pub('scheduleClear', { ids })
                  if (r.cleared)
                    notifyUndo(`Cleared the time of ${r.cleared} video(s)`, before, { facebook: true })
                  else notify('None of them had a time to clear')
                } catch (err) {
                  notify(errorText(err), 'warn')
                }
            }}
          >
            Clear times
          </Button>
          <Button
            icon={<SkipForward size={14} />}
            title="Don’t post the chosen videos on Facebook (Instagram is unchanged)"
            data-testid="bulk-skip-facebook"
            onClick={async () => {
              if (
                await askConfirm({
                  title: `Don’t post ${ids.length} video(s) on Facebook?`,
                  message:
                    'They are skipped on Facebook and lose their Facebook times; Instagram is unchanged. You can undo it right after.',
                  confirmLabel: 'Skip Facebook',
                  tone: 'danger',
                })
              )
                try {
                  const before = await snapshotPlans(ids)
                  const r = await pub('bulkUpdate', { ids, patch: { action: 'SKIP', scheduledAt: null } })
                  notifyUndo(
                    `${r.updated} video(s) won’t go to Facebook${r.skipped.length ? `; ${r.skipped.length} unchanged (${r.skipped[0]?.reason})` : ''}`,
                    before,
                    { facebook: true },
                  )
                } catch (err) {
                  notify(errorText(err), 'warn')
                }
            }}
          >
            Skip Facebook
          </Button>
          <Button icon={<RotateCcw size={14} />} onClick={() => void retryMany('facebook', ids)}>
            Retry failed
          </Button>
          <Button
            icon={<ClipboardCheck size={14} />}
            title="Check that they can be published: file, caption, specs, times"
            data-testid="bulk-validate"
            onClick={() => startJob(pub('validate', { ids }))}
          >
            Check
          </Button>
          <Button
            icon={<ScanSearch size={14} />}
            title="Measure the files again and re-pick Reel or Page video (after editing a file)"
            onClick={() => startJob(pub('recheck', { ids }))}
          >
            Recheck files
          </Button>
          <Button variant="primary" icon={<Send size={14} />} onClick={() => openDialog('plan')}>
            Publish selected
          </Button>
          <button
            type="button"
            className="ml-auto text-muted hover:text-fg"
            onClick={() => setSelected(new Set())}
          >
            Clear selection
          </button>
        </div>
      )}

      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Spinner />}
      {data && items.length === 0 && (
        <Empty title={mode === 'queue' ? 'Nothing waiting' : 'The library is empty'}>
          {mode === 'queue'
            ? 'Export a project with “Send to publishing” ticked, or add videos in the Library.'
            : 'Add videos, scan a folder, or import from reel-cli (Settings).'}
        </Empty>
      )}

      {groups.map((g) => (
        <section key={g.key} className="mb-4">
          {g.title && (
            <h3 className="mb-1.5 flex items-center gap-2 text-[12px] font-semibold text-muted">
              {g.title}
              <Badge>{g.items.length}</Badge>
              <button
                type="button"
                className="text-[11px] font-normal text-faint hover:text-fg"
                onClick={() => setSelected((s) => new Set([...s, ...g.items.map((v) => v.id)]))}
              >
                select all
              </button>
            </h3>
          )}
          <div className="overflow-hidden rounded-xl border border-line">
            <table className="w-full table-fixed text-left">
              <thead className="bg-panel text-[11px] uppercase tracking-wider text-faint">
                <tr>
                  <th className="w-8 px-2 py-2">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      className="accent-accent"
                      checked={g.items.length > 0 && g.items.every((v) => selected.has(v.id))}
                      onChange={(e) =>
                        setSelected((s) => {
                          const next = new Set(s)
                          for (const v of g.items) {
                            if (e.target.checked) next.add(v.id)
                            else next.delete(v.id)
                          }
                          return next
                        })
                      }
                    />
                  </th>
                  <th className="w-16 py-2" />
                  <th className="py-2">Video</th>
                  <th className="w-56 py-2">Facebook</th>
                  <th className="w-56 py-2">Instagram</th>
                  <th className="w-24 py-2" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {g.items.map((v) => (
                  <Row
                    key={v.id}
                    v={v}
                    checked={selected.has(v.id)}
                    onToggle={() => toggle(v.id)}
                    onSend={() => setSendIds([v.id])}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {data?.nextCursor !== null && data && (
        <Button
          data-testid="library-more"
          disabled={loading}
          onClick={() => setShown({ filterKey, wanted: wanted + PAGE })}
        >
          Show more ({data.total - items.length} left)
        </Button>
      )}

      {sendIds && <PublishPlanDialog ids={sendIds} onClose={() => setSendIds(null)} />}
      {dialog?.kind === 'plan' && (
        <PublishPlanDialog ids={dialog.ids.length ? dialog.ids : undefined} onClose={closeDialog} />
      )}
      {dialog?.kind === 'schedule' && (
        <AutoScheduleDialog ids={dialog.ids.length ? dialog.ids : undefined} onClose={closeDialog} />
      )}
      {dialog?.kind === 'bulk' && <BulkEditDialog ids={dialog.ids} onClose={closeDialog} />}
      {dialog?.kind === 'shift' && <ShiftTimesDialog ids={dialog.ids} onClose={closeDialog} />}
      {dialog?.kind === 'csv' && <CsvImportDialog onClose={closeDialog} />}
    </div>
  )
}

function Row({
  v,
  checked,
  onToggle,
  onSend,
}: {
  v: VideoSummary
  checked: boolean
  onToggle: () => void
  onSend: () => void
}) {
  const open = usePublishStore((s) => s.openVideo)
  const igMax = useInstagramMaxSeconds()
  const sendable = v.state === 'READY' && (v.action === 'SCHEDULE' || v.action === 'POST_NOW')
  const skippable = ['NEW', 'READY', 'HELD'].includes(v.state)
  return (
    <tr
      data-testid="publish-video-row"
      data-id={v.id}
      className="group cursor-pointer border-t border-line bg-app/40 hover:bg-raised/60"
      onClick={() => open(v.id)}
    >
      <td className="px-2" onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox"
          aria-label={`Select ${v.filename}`}
          className="accent-accent"
          checked={checked}
          onChange={onToggle}
        />
      </td>
      <td className="py-1.5">
        <Thumb v={v} />
      </td>
      <td className="min-w-0 py-1.5 pr-3">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium">
            {v.source ? `Part ${v.source.part}/${v.source.total}` : v.filename}
          </span>
          {v.target === 'VIDEO' && <Badge>Page video</Badge>}
          {!v.fileExists && <Badge tone="error">file missing</Badge>}
          {v.specOk === false && <Badge tone="warn">spec</Badge>}
        </div>
        <p className="truncate text-[12px] text-muted">
          {v.caption || <span className="text-faint">No caption</span>}
        </p>
      </td>
      <td className="py-1.5">
        <PlatformCell
          state={v.state}
          at={v.state === 'PUBLISHED' ? v.publishedAt : v.scheduledAt}
          error={v.lastError}
          overdue={v.overdue}
        />
      </td>
      <td className="py-1.5">
        {v.instagram ? (
          <PlatformCell
            state={v.instagram.state}
            at={v.instagram.state === 'PUBLISHED' ? v.instagram.publishedAt : v.instagram.scheduledAt}
            error={v.instagram.lastError}
            overdue={v.instagram.overdue}
            platform="instagram"
          />
        ) : (
          <span className="text-[12px] text-faint">
            {(v.durationS ?? 0) > igMax + 0.5 ? `over ${durationLimitLabel(igMax)}: Facebook only` : '—'}
          </span>
        )}
      </td>
      <td className="py-1.5 pr-2" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-end gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          {sendable && (
            <RowAction label="Send to Facebook now" testId="row-send" onClick={onSend}>
              <Send size={13} />
            </RowAction>
          )}
          {v.lost && (
            <RowAction
              label="It was deleted (don’t send it again)"
              testId="row-deleted"
              onClick={() => void settleDeleted('facebook', [v.id])}
            >
              <Trash2 size={13} />
            </RowAction>
          )}
          {v.state === 'FAILED' && (
            <RowAction label={v.lost ? 'Send again…' : 'Retry'} onClick={() => void retryOne('facebook', v)}>
              <RotateCcw size={13} />
            </RowAction>
          )}
          {skippable && (
            <RowAction
              label="Skip (don’t post)"
              onClick={() =>
                void act(pub('bulkUpdate', { ids: [v.id], patch: { action: 'SKIP' } }), 'Skipped')
              }
            >
              <SkipForward size={13} />
            </RowAction>
          )}
        </div>
      </td>
    </tr>
  )
}

function PlatformCell({
  state,
  at,
  error,
  overdue,
  platform: p = 'facebook',
}: {
  state: VideoSummary['state'] | NonNullable<VideoSummary['instagram']>['state']
  at: string | null
  error: string | null
  overdue: boolean
  platform?: 'facebook' | 'instagram'
}) {
  return (
    <div className="min-w-0" title={error ?? undefined}>
      <StateBadge state={state} platform={p} overdue={overdue} />
      <p className="mt-0.5 truncate text-[11px] text-muted">
        {at ? `${when(at)} · ${relative(at)}` : error ? error : ''}
      </p>
    </div>
  )
}

function Thumb({ v }: { v: VideoSummary }) {
  const url = useThumbnail(v.fileExists ? v.filePath : '', Math.min(1, (v.durationS ?? 2) / 2), 96, 'low')
  return (
    <div className="h-12 w-[27px] overflow-hidden rounded bg-raised">
      {url && v.fileExists && <img src={url} alt="" className="h-full w-full object-cover" />}
    </div>
  )
}

function groupByRun(items: VideoSummary[]) {
  const map = new Map<string, { key: string; title: string; items: VideoSummary[] }>()
  for (const v of items) {
    const key = v.source ? `${v.source.project}|${v.source.run}` : 'other'
    const title = v.source
      ? `${v.source.project.replace(/^projects\//, '')} · export ${v.source.run}`
      : 'Other videos'
    const g = map.get(key) ?? { key, title, items: [] }
    g.items.push(v)
    map.set(key, g)
  }
  for (const g of map.values())
    g.items.sort((a, b) => (a.source?.part ?? 0) - (b.source?.part ?? 0) || a.id - b.id)
  return [...map.values()].sort((a, b) =>
    a.key === 'other' ? 1 : b.key === 'other' ? -1 : b.key.localeCompare(a.key),
  )
}

function RowAction(props: { label: string; testId?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      data-testid={props.testId}
      onClick={props.onClick}
      className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-panel text-muted hover:border-faint hover:text-fg"
    >
      {props.children}
    </button>
  )
}

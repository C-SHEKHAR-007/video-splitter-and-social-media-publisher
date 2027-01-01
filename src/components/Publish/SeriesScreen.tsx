import { useState } from 'react'
import { ArrowLeft, CalendarClock, Layers, MoveHorizontal, Pencil, Type } from 'lucide-react'
import {
  canCaption,
  type SeriesDetail,
  type SeriesPlatformCounts,
  type SeriesSummary,
  type VideoState,
} from '@shared/publishing'
import { act, pub, usePublishQuery, usePublishStore } from '@/store/publishStore'
import { Button } from '../ui/Button'
import { BulkEditDialog } from './dialogs'
import { TimeCell } from './PostControls'
import { SeriesScheduleDialog, ShiftTimesDialog } from './SeriesDialogs'
import { Badge, Card, Empty, ErrorNote, FileName, PageHeader, PlatformMark, Spinner, StateBadge } from './ui'
import { inputClass, relative, when } from './format'

/*
 * Series: the parts of one story together (grouped by project, or by file name without its number),
 * with where each stands on Facebook and Instagram, what needs attention, and tools that keep the
 * episode order: schedule, shift, caption all.
 */

const SENT: VideoState[] = ['UPLOADING', 'FINISHING', 'PROCESSING', 'SCHEDULED', 'PUBLISHED', 'DRAFT']
const IG_CHANGEABLE = ['NEW', 'READY', 'HELD', 'FAILED', 'UPLOADED', 'SKIPPED']

type Dialog = 'schedule' | 'shift' | 'caption' | null

export function SeriesScreen() {
  // In the store, so search and Analytics can open a series directly.
  const openKey = usePublishStore((s) => s.seriesKey)
  const setOpenKey = usePublishStore((s) => s.openSeries)
  if (openKey) return <SeriesView seriesKey={openKey} onBack={() => setOpenKey(null)} />
  return <SeriesList onOpen={setOpenKey} />
}

function SeriesList({ onOpen }: { onOpen: (key: string) => void }) {
  const { data, error } = usePublishQuery('listSeries', {})
  const [dialog, setDialog] = useState<{ kind: Dialog; series: SeriesSummary } | null>(null)
  return (
    <div data-testid="publish-series">
      <PageHeader
        title="Series"
        sub="The parts of each story together: plan, caption and follow them in order"
      />
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Spinner />}
      {data?.length === 0 && (
        <Empty icon={<Layers size={22} />} title="No series yet">
          Videos whose names differ only by their number (…_part_1, …_part_2) and parts exported from one
          Studio project show up here as a series.
        </Empty>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        {data?.map((s) => (
          <SeriesCard
            key={s.key}
            series={s}
            onOpen={() => onOpen(s.key)}
            onDialog={(kind) => setDialog({ kind, series: s })}
          />
        ))}
      </div>
      {dialog?.kind === 'schedule' && (
        <SeriesScheduleDialog series={dialog.series} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'caption' && <CaptionAll series={dialog.series} onClose={() => setDialog(null)} />}
    </div>
  )
}

function SeriesCard(props: { series: SeriesSummary; onOpen: () => void; onDialog: (kind: Dialog) => void }) {
  const s = props.series
  return (
    <Card
      testId="series-card"
      title={
        <button
          type="button"
          className="flex min-w-0 items-center gap-2 text-left hover:underline"
          onClick={props.onOpen}
        >
          <Layers size={15} className="shrink-0 text-accent-fg" />
          <span className="truncate normal-case tracking-normal text-fg" title={s.name}>
            {s.name}
          </span>
        </button>
      }
      action={<Badge>{s.episodes} episodes</Badge>}
    >
      <div className="grid gap-2.5">
        <Progress platform="facebook" counts={s.facebook} total={s.episodes} />
        {s.instagram && <Progress platform="instagram" counts={s.instagram} total={s.episodes} />}
        <p className="text-[12px] text-muted" data-testid="series-next">
          {s.next ? (
            <>
              Next:{' '}
              <span className="font-semibold text-fg">
                {s.next.episode !== null ? `Ep ${s.next.episode}` : 'an episode'}
              </span>{' '}
              · {when(s.next.at)} ({relative(s.next.at)}) on{' '}
              {s.next.platform === 'facebook' ? 'Facebook' : 'Instagram'}
            </>
          ) : s.facebook.missed + (s.instagram?.missed ?? 0) > 0 ? (
            'Nothing ahead: posts missed their time'
          ) : (
            'Nothing planned ahead'
          )}
        </p>
        <Issues series={s} limit={3} />
        <div className="flex flex-wrap gap-2 pt-1">
          <Button variant="primary" data-testid="series-open" onClick={props.onOpen}>
            Open
          </Button>
          <Button
            icon={<CalendarClock size={13} />}
            data-testid="series-schedule-open"
            onClick={() => props.onDialog('schedule')}
          >
            Schedule
          </Button>
          <Button
            icon={<Type size={13} />}
            data-testid="series-caption-open"
            onClick={() => props.onDialog('caption')}
          >
            Caption all
          </Button>
        </div>
      </div>
    </Card>
  )
}

function Progress({
  platform,
  counts,
  total,
}: {
  platform: 'facebook' | 'instagram'
  counts: SeriesPlatformCounts
  total: number
}) {
  const parts = [
    { n: counts.published, cls: 'bg-ok', label: 'live' },
    { n: counts.scheduled, cls: 'bg-accent', label: 'planned' },
    { n: counts.missed, cls: 'bg-warn', label: 'missed' },
    { n: counts.failed, cls: 'bg-danger', label: 'failed' },
    { n: counts.skipped, cls: 'bg-faint/50', label: 'skipped' },
  ]
  const text = [
    ...parts.filter((p) => p.n > 0).map((p) => `${p.n} ${p.label}`),
    counts.unplanned ? `${counts.unplanned} no time` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className="grid gap-1" data-testid={`series-progress-${platform}`}>
      <div className="flex items-center justify-between text-[12px]">
        <span className="flex items-center gap-1.5 text-muted">
          <PlatformMark platform={platform} size={13} /> {platform === 'facebook' ? 'Facebook' : 'Instagram'}
        </span>
        <span className="text-muted">{text || '—'}</span>
      </div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-line" role="img" aria-label={text}>
        {parts.map((p) =>
          p.n ? (
            <span key={p.label} className={p.cls} style={{ width: `${(p.n / Math.max(total, 1)) * 100}%` }} />
          ) : null,
        )}
      </div>
    </div>
  )
}

function Issues({ series, limit }: { series: SeriesSummary; limit?: number }) {
  const shown = limit ? series.issues.slice(0, limit) : series.issues
  if (!shown.length) return null
  return (
    <ul className="grid gap-1 text-[12px]" data-testid="series-issues">
      {shown.map((i) => (
        <li
          key={i.kind}
          className={
            i.kind === 'failed' ? 'text-danger' : i.kind === 'no-number' ? 'text-muted' : 'text-warn'
          }
        >
          • {i.text}
        </li>
      ))}
    </ul>
  )
}

/** Caption every episode not yet sent, numbered across the whole series, and keep it as the series caption. */
function CaptionAll({ series, onClose }: { series: SeriesSummary; onClose: () => void }) {
  const { data } = usePublishQuery('seriesDetail', { key: series.key }, { live: 'none' })
  if (!data) return null
  const ids = data.episodes.map((e) => e.video.id)
  const open = data.episodes.filter((e) => canCaption(e.video)).map((e) => e.video.id)
  return (
    <BulkEditDialog
      ids={ids}
      applyTo={open}
      title={`Caption ${series.name} (${open.length} episode(s) not yet sent)`}
      initialCaption={series.caption ?? ''}
      initialTags={series.hashtags}
      onApplied={(caption, hashtags) => {
        if (caption.trim()) void pub('saveSeries', { key: series.key, caption, hashtags })
      }}
      onClose={onClose}
    />
  )
}

function SeriesView({ seriesKey, onBack }: { seriesKey: string; onBack: () => void }) {
  const { data, error } = usePublishQuery('seriesDetail', { key: seriesKey })
  const [dialog, setDialog] = useState<Dialog>(null)
  const [shiftFrom, setShiftFrom] = useState<number | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const open = usePublishStore((s) => s.openVideo)
  if (error)
    return (
      <div>
        <Button icon={<ArrowLeft size={14} />} onClick={onBack}>
          All series
        </Button>
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      </div>
    )
  if (!data) return <Spinner />
  const s = data.series
  const shiftIds = shiftIdsFrom(data, shiftFrom)

  return (
    <div data-testid="series-view">
      <button
        type="button"
        className="mb-2 flex items-center gap-1.5 text-[12px] text-muted hover:text-fg"
        onClick={onBack}
      >
        <ArrowLeft size={13} /> All series
      </button>
      <PageHeader
        title={s.name}
        sub={`${s.episodes} episodes${s.numbered < s.episodes ? ` · ${s.episodes - s.numbered} without a number` : ''}`}
        actions={
          <>
            <Button
              icon={<Pencil size={13} />}
              data-testid="series-rename"
              onClick={() => setRenaming(s.name)}
            >
              Rename
            </Button>
            <Button
              icon={<Type size={13} />}
              data-testid="series-caption-open"
              onClick={() => setDialog('caption')}
            >
              Caption all
            </Button>
            <Button
              icon={<MoveHorizontal size={13} />}
              data-testid="series-shift-open"
              onClick={() => setDialog('shift')}
            >
              Shift times
            </Button>
            <Button
              variant="primary"
              icon={<CalendarClock size={13} />}
              data-testid="series-schedule-open"
              onClick={() => setDialog('schedule')}
            >
              Schedule
            </Button>
          </>
        }
      />
      {renaming !== null && (
        <form
          className="mb-4 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void act(pub('saveSeries', { key: s.key, name: renaming }), 'Series renamed').then(() =>
              setRenaming(null),
            )
          }}
        >
          <input
            autoFocus
            className={`${inputClass} w-80`}
            data-testid="series-name"
            value={renaming}
            onChange={(e) => setRenaming(e.target.value)}
          />
          <Button variant="primary" type="submit">
            Save
          </Button>
          <Button onClick={() => setRenaming(null)}>Cancel</Button>
        </form>
      )}
      <div className="mb-4 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Card title="Progress">
          <div className="grid gap-2.5">
            <Progress platform="facebook" counts={s.facebook} total={s.episodes} />
            {s.instagram && <Progress platform="instagram" counts={s.instagram} total={s.episodes} />}
          </div>
        </Card>
        <Card title="Needs attention">
          {s.issues.length ? (
            <Issues series={s} />
          ) : (
            <p className="text-[12px] text-muted">Nothing: every episode is in order.</p>
          )}
        </Card>
      </div>
      <Card title="Episodes">
        <p className="mb-1 text-[12px] text-muted">
          Click a time to move one episode; open an episode for its caption, Post now or Skip.
        </p>
        <div
          className={`grid items-center text-[12px] ${
            s.instagram
              ? 'grid-cols-[3rem_minmax(0,1fr)_16rem_16rem]'
              : 'grid-cols-[3rem_minmax(0,1fr)_16rem]'
          }`}
        >
          <span className="py-1.5 text-faint">Ep</span>
          <span className="py-1.5 text-faint">Video</span>
          <span className="flex items-center gap-1.5 py-1.5 text-faint">
            <PlatformMark platform="facebook" size={12} /> Facebook
          </span>
          {s.instagram && (
            <span className="flex items-center gap-1.5 py-1.5 text-faint">
              <PlatformMark platform="instagram" size={12} /> Instagram
            </span>
          )}
          {data.episodes.map(({ episode, video: v }) => {
            const fbChangeable = !SENT.includes(v.state) && v.state !== 'FAILED'
            const igChangeable =
              !v.instagram || (IG_CHANGEABLE.includes(v.instagram.state) && !v.instagram.lost)
            return (
              <div key={v.id} className="contents" data-testid="series-episode">
                <span className="self-stretch border-t border-line py-2 pr-3 font-semibold leading-[2.4rem] text-accent-fg">
                  {episode ?? '—'}
                </span>
                <button
                  type="button"
                  className="min-w-0 self-stretch border-t border-line py-2 pr-3 text-left hover:underline"
                  onClick={() => open(v.id)}
                >
                  <FileName name={v.filename} className="text-[13px]" />
                  <span className="block truncate text-faint" title={v.caption ?? undefined}>
                    {v.caption?.split('\n')[0] || 'no caption'}
                  </span>
                </button>
                <span className="flex min-w-0 items-center gap-1.5 self-stretch border-t border-line py-2 pr-3">
                  <StateBadge state={v.state} overdue={v.overdue} />
                  {v.action === 'SKIP' ? (
                    <span className="text-faint">skipped</span>
                  ) : (
                    <TimeCell
                      id={v.id}
                      platform="facebook"
                      at={v.action === 'POST_NOW' ? null : (v.publishedAt ?? v.scheduledAt)}
                      editable={fbChangeable}
                      className="min-w-0 text-muted"
                      label={
                        v.state === 'PUBLISHED'
                          ? undefined
                          : v.action === 'POST_NOW'
                            ? 'post now'
                            : v.scheduledAt
                              ? undefined
                              : 'no time · set one'
                      }
                    />
                  )}
                </span>
                {s.instagram && (
                  <span className="flex min-w-0 items-center gap-1.5 self-stretch border-t border-line py-2 pr-3">
                    {v.instagram ? (
                      <StateBadge state={v.instagram.state} overdue={v.instagram.overdue} />
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                    {v.instagram?.action === 'SKIP' ? (
                      <span className="text-faint">skipped</span>
                    ) : (
                      <TimeCell
                        id={v.id}
                        platform="instagram"
                        at={
                          v.instagram?.action === 'POST_NOW'
                            ? null
                            : (v.instagram?.publishedAt ?? v.instagram?.scheduledAt ?? null)
                        }
                        editable={igChangeable && s.instagram !== null}
                        className="min-w-0 text-muted"
                        label={
                          v.instagram?.state === 'PUBLISHED'
                            ? undefined
                            : v.instagram?.action === 'POST_NOW'
                              ? 'post now'
                              : v.instagram?.scheduledAt
                                ? undefined
                                : 'no time · set one'
                        }
                      />
                    )}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      </Card>

      {dialog === 'schedule' && <SeriesScheduleDialog series={s} onClose={() => setDialog(null)} />}
      {dialog === 'caption' && <CaptionAll series={s} onClose={() => setDialog(null)} />}
      {dialog === 'shift' && (
        <ShiftTimesDialog
          ids={shiftIds}
          title={`Shift ${s.name}`}
          before={<ShiftFrom data={data} value={shiftFrom} onChange={setShiftFrom} />}
          onClose={() => {
            setDialog(null)
            setShiftFrom(null)
          }}
        />
      )}
    </div>
  )
}

function shiftIdsFrom(data: SeriesDetail, from: number | null): number[] {
  return data.episodes.filter((e) => from === null || (e.episode ?? Infinity) >= from).map((e) => e.video.id)
}

/** "From episode N" for the shift: everything after a missed or moved episode. */
function ShiftFrom(props: {
  data: SeriesDetail
  value: number | null
  onChange: (n: number | null) => void
}) {
  const numbers = [
    ...new Set(props.data.episodes.map((e) => e.episode).filter((n): n is number => n !== null)),
  ]
  return (
    <div>
      <label className="flex items-center gap-2 text-muted">
        Which episodes
        <select
          className={`${inputClass} h-7`}
          data-testid="shift-from"
          value={props.value ?? ''}
          onChange={(e) => props.onChange(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">All of them</option>
          {numbers.map((n) => (
            <option key={n} value={n}>
              From episode {n}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}

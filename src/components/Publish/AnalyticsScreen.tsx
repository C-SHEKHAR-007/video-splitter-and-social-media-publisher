import { useEffect, useState } from 'react'
import { Download, Eye, Heart, RefreshCw, ShieldAlert, Timer, Users } from 'lucide-react'
import type { AnalyticsView } from '@shared/publishing'
import { platform } from '@/platform'
import { errorText, pub, usePublishQuery, usePublishStore } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/controls'
import { Modal } from './Modal'
import { Card, ErrorNote, FileName, PageHeader, PlatformMark, Spinner, Stat } from './ui'
import { relative } from './format'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function AnalyticsScreen() {
  const [days, setDays] = useState<'7' | '30' | '90'>('30')
  const { data, error, reload } = usePublishQuery('analytics', { days: Number(days) })
  // A sync brings new numbers: reload when one finishes; the button shows one running.
  const syncing = usePublishStore((s) =>
    s.jobs.some((j) => j.kind === 'insights-sync' && (j.status === 'running' || j.status === 'queued')),
  )
  const lastSync = usePublishStore(
    (s) => s.jobs.find((j) => j.kind === 'insights-sync' && j.status === 'succeeded')?.id ?? null,
  )
  useEffect(() => {
    if (lastSync) reload()
    // only a newly finished sync should reload
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastSync])
  const notify = useUiStore((s) => s.notify)
  const openVideo = usePublishStore((s) => s.openVideo)
  const openSeries = usePublishStore((s) => s.openSeries)
  const [useTimes, setUseTimes] = useState<string[] | null>(null)

  const sync = () =>
    void pub('syncInsights', {})
      .then(() => notify('Syncing insights…'))
      .catch((err: unknown) => notify(errorText(err), 'warn'))
  const exportCsv = async () => {
    try {
      const r = await pub('analyticsCsv', { days: Number(days) })
      if (!r.rows) {
        notify('Nothing was posted in this range.', 'warn')
        return
      }
      const path = await platform.publishing.saveCsv(r.csv, `reel-studio-analytics-${days}d.csv`)
      if (path) notify(`Saved ${r.rows} post(s) to ${path.split(/[\\/]/).pop()}`)
    } catch (err) {
      notify(errorText(err), 'warn')
    }
  }

  return (
    <div data-testid="publish-analytics">
      <PageHeader
        title="Analytics"
        sub={
          data?.lastInsightsSync
            ? `Numbers synced ${relative(data.lastInsightsSync)} · last ${days} days`
            : `Last ${days} days, from your own publishing data`
        }
        actions={
          <>
            <div className="w-48">
              <Segmented
                value={days}
                onChange={setDays}
                options={[
                  { value: '7', label: '7 days' },
                  { value: '30', label: '30 days' },
                  { value: '90', label: '90 days' },
                ]}
              />
            </div>
            <Button
              icon={<Download size={14} />}
              data-testid="analytics-csv"
              onClick={() => void exportCsv()}
            >
              CSV
            </Button>
            <Button
              icon={<RefreshCw size={14} />}
              data-testid="analytics-sync"
              title="Reads views, reach and engagement from Meta"
              disabled={syncing}
              onClick={sync}
            >
              {syncing ? 'Syncing…' : 'Sync now'}
            </Button>
          </>
        }
      />
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Spinner />}
      {data && (
        <div className="space-y-4">
          <AccessNote data={data} onSync={sync} />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Stat
              label="Facebook posts"
              value={data.posted.facebook}
              tone="info"
              icon={<PlatformMark platform="facebook" size={16} />}
            />
            <Stat
              label="Instagram posts"
              value={data.posted.instagram}
              tone="live"
              icon={<PlatformMark platform="instagram" size={16} />}
            />
            <Stat
              label="Views"
              value={number(data.totals.views)}
              hint={
                data.totals.withNumbers ? `${data.totals.withNumbers} post(s) with numbers` : 'no numbers yet'
              }
              icon={<Eye size={16} />}
            />
            <Stat
              label="Reach"
              value={number(data.totals.reach)}
              hint="people reached"
              icon={<Users size={16} />}
            />
            <Stat
              label="Interactions"
              value={number(data.totals.interactions)}
              hint="likes, comments, shares"
              icon={<Heart size={16} />}
            />
            <Stat
              label="Failures"
              value={data.failures.reduce((t, f) => t + f.count, 0)}
              tone={data.failures.length ? 'error' : 'muted'}
              iconTone={data.failures.length ? 'error' : 'ok'}
              icon={<ShieldAlert size={16} />}
            />
          </div>
          <Card
            title="Posts per day"
            action={
              data.avgMinutesToLive !== null && (
                <span
                  className="flex items-center gap-1 text-[12px] text-muted"
                  title="Parts made in Reel Studio"
                >
                  <Timer size={12} /> export → live {formatMinutes(data.avgMinutesToLive)} on average
                </span>
              )
            }
          >
            <Bars data={data} />
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Top posts" testId="analytics-top">
              {data.topPosts.length ? (
                <ul className="space-y-1">
                  {data.topPosts.map((p) => (
                    <li key={`${p.platform}-${p.videoId}`}>
                      <button
                        type="button"
                        data-testid="analytics-top-post"
                        className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-fg/[0.05]"
                        onClick={() => openVideo(p.videoId)}
                      >
                        <PlatformMark platform={p.platform} size={13} />
                        <FileName name={p.label ?? p.filename} className="flex-1" />
                        <span className="shrink-0 tabular-nums text-muted">
                          {p.views.toLocaleString()} views
                          {p.reach !== null && (
                            <span className="text-faint"> · {p.reach.toLocaleString()} reached</span>
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted">Shows once views are synced for posts in this range.</p>
              )}
            </Card>
            <Card title="Series" testId="analytics-series">
              {data.series.length ? (
                <table className="w-full text-left text-[12px]">
                  <thead className="text-faint">
                    <tr>
                      <th className="pb-1 font-normal">Series</th>
                      <th className="pb-1 text-right font-normal">Episodes</th>
                      <th className="pb-1 text-right font-normal">Posted</th>
                      <th className="pb-1 text-right font-normal">Views</th>
                      <th className="pb-1 text-right font-normal">Avg / post</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.series.map((s) => (
                      <tr
                        key={s.key}
                        className="cursor-pointer border-t border-line hover:bg-fg/[0.03]"
                        onClick={() => openSeries(s.key)}
                      >
                        <td className="max-w-0 truncate py-1">{s.name}</td>
                        <td className="py-1 text-right tabular-nums">{s.episodes}</td>
                        <td className="py-1 text-right tabular-nums" title="Facebook + Instagram">
                          {s.facebook} + {s.instagram}
                        </td>
                        <td className="py-1 text-right tabular-nums">{number(s.views)}</td>
                        <td className="py-1 text-right tabular-nums">{number(s.avgViews)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-muted">No episodes posted in this range.</p>
              )}
            </Card>
            <Card title={data.heatmapKind === 'views' ? 'Average views by day and hour' : 'When you posted'}>
              <Heatmap data={data} />
            </Card>
            <Card title="Best hours" testId="analytics-best">
              <BestHours data={data} onUse={setUseTimes} />
            </Card>
            <Card title="Uploads vs the daily limit">
              <UploadBars data={data} />
            </Card>
            <Card title="Formats">
              <Table
                head={['Format', 'Posts', 'Avg views']}
                rows={data.formats.map((f) => [f.label, f.posts, f.avgViews?.toLocaleString() ?? '—'])}
              />
            </Card>
            <Card title="Failures by reason">
              <Table head={['Reason', 'Count']} rows={data.failures.map((f) => [f.reason, f.count])} />
            </Card>
          </div>
        </div>
      )}
      {useTimes && <UseTimesDialog times={useTimes} onClose={() => setUseTimes(null)} />}
    </div>
  )
}

const number = (n: number | null) => (n === null ? '—' : n.toLocaleString())

/** One more Facebook login, only for reading the numbers (Instagram's too when it is linked). */
function GrantAccess({ again = false }: { again?: boolean }) {
  const accounts = usePublishQuery('accounts', {}, { live: 'settings' }).data
  const notify = useUiStore((s) => s.notify)
  return (
    <Button
      data-testid="analytics-grant"
      disabled={!accounts?.facebook.connected}
      title={accounts?.facebook.connected ? undefined : 'Connect Facebook first'}
      onClick={() =>
        void pub('connectFacebook', {
          withInstagram: accounts?.instagram.connected ?? false,
          withAnalytics: true,
        })
          .then(() => notify('Finish the login in your browser.'))
          .catch((err: unknown) => notify(errorText(err), 'warn'))
      }
    >
      {again ? 'Grant access again' : 'Grant access'}
    </Button>
  )
}

/** Why numbers are missing, and the one thing to do about it. */
function AccessNote({ data, onSync }: { data: AnalyticsView; onSync: () => void }) {
  const box = 'flex flex-wrap items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-muted'
  const igNote = !data.instagramInsights && (
    <p className="text-[12px] text-faint">
      Instagram numbers need Instagram linked through the Facebook Page; a direct Instagram login can’t read
      them.
    </p>
  )
  if (data.insights === 'not-granted' && data.accessMissing.includes('facebook'))
    return (
      <div className={box} data-testid="analytics-access">
        <span className="flex-1">
          Facebook no longer lets Reel Studio read the numbers: the access was removed, or a later login
          didn’t include it. Syncing has stopped until you grant it again.
        </span>
        <GrantAccess again />
      </div>
    )
  if (data.insights === 'not-granted')
    return (
      <div className={box} data-testid="analytics-access">
        <span className="flex-1">
          Views, reach and engagement need analytics access: one more Facebook login, only for reading the
          numbers. Everything else here comes from your own data.
        </span>
        <GrantAccess />
      </div>
    )
  const igMissing = data.accessMissing.includes('instagram') && (
    <div className={box} data-testid="analytics-access-instagram">
      <span className="flex-1">
        Instagram doesn’t let Reel Studio read its numbers yet (the Instagram insights permission is missing).
        Facebook numbers still sync.
      </span>
      <GrantAccess again />
    </div>
  )
  if (igMissing && data.insights !== 'never-synced') return igMissing
  if (data.insights === 'never-synced')
    return (
      <div className={box} data-testid="analytics-access">
        <span className="flex-1">
          Access granted. The first sync hasn’t run yet (it runs by itself every few hours).
        </span>
        <Button onClick={onSync}>Sync now</Button>
      </div>
    )
  if (data.insights === 'no-data')
    return (
      <div className={box} data-testid="analytics-access">
        <span className="flex-1">
          No numbers for posts in this range yet. Meta shows them a few hours after a post goes live.
        </span>
        {igNote}
      </div>
    )
  return igNote ? <div className={box}>{igNote}</div> : null
}

function BestHours({ data, onUse }: { data: AnalyticsView; onUse: (times: string[]) => void }) {
  const { hours, suggestion, needed } = data.bestTimes
  if (!hours.length)
    return (
      <p className="text-muted">
        Needs views for at least {needed} posts, with two or more at the same hour ({data.totals.withNumbers}{' '}
        so far).
      </p>
    )
  const max = Math.max(1, ...hours.map((h) => h.avgViews))
  return (
    <div className="space-y-2">
      <ul className="space-y-1">
        {hours.map((h) => (
          <li key={h.hour} className="flex items-center gap-2 text-[12px]">
            <span className="w-12 tabular-nums text-muted">{String(h.hour).padStart(2, '0')}:00</span>
            <span className="h-2 flex-1 overflow-hidden rounded-full bg-raised">
              <span
                className="block h-full rounded-full bg-accent/70"
                style={{ width: `${(h.avgViews / max) * 100}%` }}
              />
            </span>
            <span className="w-28 text-right tabular-nums text-muted">
              {h.avgViews.toLocaleString()} avg · {h.posts}
            </span>
          </li>
        ))}
      </ul>
      {suggestion ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
          <span className="flex-1 text-[12px] text-muted">
            Suggested posting times: {suggestion.join(', ')}
          </span>
          <Button data-testid="analytics-use-times" onClick={() => onUse(suggestion)}>
            Use as posting times
          </Button>
        </div>
      ) : (
        <p className="text-[12px] text-faint">
          Suggestions come with views for {needed}+ posts ({data.totals.withNumbers} so far).
        </p>
      )}
    </div>
  )
}

/** Makes the suggested hours the Reel posting times, with Undo. */
function UseTimesDialog({ times, onClose }: { times: string[]; onClose: () => void }) {
  const settings = usePublishQuery('settings', {}, { live: 'settings' }).data
  const notify = useUiStore((s) => s.notify)
  const [error, setError] = useState<string | null>(null)
  const current = settings?.values.REEL_SLOTS ?? ''
  const apply = async () => {
    try {
      const before = settings?.values.REEL_SLOTS ?? ''
      const stored = before === settings?.defaults.REEL_SLOTS ? '' : before
      await pub('updateSettings', { values: { REEL_SLOTS: times.join(',') } })
      notify(`Reel posting times are now ${times.join(', ')}`, 'info', {
        label: 'Undo',
        run: () =>
          void pub('updateSettings', { values: { REEL_SLOTS: stored } })
            .then(() => notify('Posting times put back'))
            .catch((err: unknown) => notify(errorText(err), 'warn')),
      })
      onClose()
    } catch (err) {
      setError(errorText(err))
    }
  }
  return (
    <Modal
      title="Use as posting times"
      onClose={onClose}
      testId="use-times-dialog"
      footer={
        <>
          <Button className="ml-auto" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            data-testid="use-times-apply"
            disabled={!settings}
            onClick={() => void apply()}
          >
            Use these times
          </Button>
        </>
      }
    >
      {error && <ErrorNote>{error}</ErrorNote>}
      <p className="mb-2">
        Reel posting times: <span className="text-muted">{current.split(',').join(', ') || '—'}</span> →{' '}
        <strong>{times.join(', ')}</strong>
      </p>
      <p className="text-[12px] text-muted">
        New plans (Auto-schedule, series schedules, free slots) use them. Posts already planned keep their
        times.
      </p>
    </Modal>
  )
}

function formatMinutes(m: number): string {
  return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`
}

function Bars({ data }: { data: AnalyticsView }) {
  const max = Math.max(1, ...data.byDay.map((d) => d.facebook + d.instagram))
  const none = data.byDay.every((d) => d.facebook + d.instagram === 0)
  return (
    <div>
      <div
        className="relative flex h-36 items-end gap-[2px] border-b border-line"
        role="img"
        aria-label="Posts per day"
      >
        {none && <EmptyChart text="Nothing posted in this period yet." />}
        {data.byDay.map((d) => (
          <div
            key={d.day}
            className="flex h-full flex-1 flex-col justify-end"
            title={`${d.day}: ${d.facebook} Facebook, ${d.instagram} Instagram`}
          >
            <div
              className="rounded-t-sm bg-[#d6249f]/80"
              style={{ height: `${(d.instagram / max) * 100}%` }}
            />
            <div className="bg-[#1877f2]/80" style={{ height: `${(d.facebook / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-faint">
        <span>{data.byDay[0]?.day}</span>
        <span className="flex gap-3">
          <span className="flex items-center gap-1">
            <PlatformMark platform="facebook" size={10} /> Facebook
          </span>
          <span className="flex items-center gap-1">
            <PlatformMark platform="instagram" size={10} /> Instagram
          </span>
        </span>
        <span>{data.byDay.at(-1)?.day}</span>
      </div>
    </div>
  )
}

function UploadBars({ data }: { data: AnalyticsView }) {
  const limit = data.uploadsPerDay[0]?.limit ?? 25
  const max = Math.max(limit, ...data.uploadsPerDay.map((d) => d.uploads))
  const none = data.uploadsPerDay.every((d) => d.uploads === 0)
  return (
    <div className="relative flex h-32 items-end gap-[2px] border-b border-line">
      {none && <EmptyChart text={`No uploads yet. The dashed line is the daily limit (${limit}).`} />}
      <div
        className="absolute inset-x-0 border-t border-dashed border-warn/60"
        style={{ bottom: `${(limit / max) * 100}%` }}
        title={`limit ${limit}`}
      />
      {data.uploadsPerDay.map((d) => (
        <div
          key={d.day}
          className="flex-1 rounded-t-sm bg-accent/70"
          style={{ height: `${(d.uploads / max) * 100}%` }}
          title={`${d.day}: ${d.uploads}`}
        />
      ))}
    </div>
  )
}

function Heatmap({ data }: { data: AnalyticsView }) {
  const { heatmap, heatmapPosts, heatmapKind } = data
  const max = Math.max(1, ...heatmap.flat())
  const none = heatmapPosts.flat().every((n) => n === 0)
  if (none) return <p className="text-muted">Nothing posted in this range yet.</p>
  return (
    <div className="grid grid-cols-[32px_repeat(24,minmax(0,1fr))] gap-[2px] text-[10px] text-faint">
      <span />
      {Array.from({ length: 24 }, (_, h) => (
        <span key={h} className="text-center">
          {h % 3 === 0 ? h : ''}
        </span>
      ))}
      {heatmap.map((row, d) => (
        <div key={d} className="contents">
          <span>{WEEKDAYS[d]}</span>
          {row.map((v, h) => {
            const n = heatmapPosts[d]?.[h] ?? 0
            return (
              <span
                key={h}
                className="aspect-square rounded-[3px]"
                style={{
                  background: n ? `rgba(2, 243, 220, ${0.15 + (0.85 * v) / max})` : 'var(--color-raised)',
                }}
                title={`${WEEKDAYS[d]} ${h}:00 · ${
                  heatmapKind === 'views' ? `${v.toLocaleString()} avg views, ${n} post(s)` : `${n} post(s)`
                }`}
              />
            )
          })}
        </div>
      ))}
    </div>
  )
}

function Table({ head, rows }: { head: string[]; rows: Array<Array<string | number>> }) {
  if (!rows.length) return <p className="text-muted">Nothing yet.</p>
  return (
    <table className="w-full text-left text-[12px]">
      <thead className="text-faint">
        <tr>
          {head.map((h, i) => (
            <th key={h} className={`pb-1 font-normal ${i ? 'text-right' : ''}`}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-t border-line">
            {r.map((c, j) => (
              <td key={j} className={`py-1 ${j ? 'text-right tabular-nums' : 'max-w-0 truncate'}`}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function EmptyChart({ text }: { text: string }) {
  return (
    <p className="pointer-events-none absolute inset-0 flex items-center justify-center px-4 text-center text-[12px] text-faint">
      {text}
    </p>
  )
}

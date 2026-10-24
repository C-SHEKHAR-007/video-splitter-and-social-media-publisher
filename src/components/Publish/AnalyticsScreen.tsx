import { useState } from 'react'
import { RefreshCw, ShieldAlert, Timer } from 'lucide-react'
import type { AnalyticsView } from '@shared/publishing'
import { errorText, pub, usePublishQuery, usePublishStore } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/controls'
import { Card, ErrorNote, FileName, PageHeader, PlatformMark, Spinner, Stat } from './ui'
import { relative } from './format'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function AnalyticsScreen() {
  const [days, setDays] = useState<'7' | '30' | '90'>('30')
  const { data, error } = usePublishQuery('analytics', { days: Number(days) })
  const notify = useUiStore((s) => s.notify)
  const go = usePublishStore((s) => s.go)

  return (
    <div data-testid="publish-analytics">
      <PageHeader
        title="Analytics"
        sub={
          data?.lastInsightsSync
            ? `Views and reach synced ${relative(data.lastInsightsSync)}`
            : 'From your own publishing data'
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
              icon={<RefreshCw size={14} />}
              title="Reads views, reach and engagement from Meta (needs analytics access in Accounts)"
              onClick={() =>
                void pub('syncInsights', {})
                  .then(() => notify('Syncing insights…'))
                  .catch((err: unknown) => notify(errorText(err), 'warn'))
              }
            >
              Sync insights
            </Button>
          </>
        }
      />
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Spinner />}
      {data && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat
              label="Posted on Facebook"
              value={data.posted.facebook}
              tone="info"
              icon={<PlatformMark platform="facebook" size={16} />}
            />
            <Stat
              label="Posted on Instagram"
              value={data.posted.instagram}
              tone="live"
              icon={<PlatformMark platform="instagram" size={16} />}
            />
            <Stat
              label="Export → live"
              value={data.avgMinutesToLive === null ? '—' : formatMinutes(data.avgMinutesToLive)}
              hint="average, parts made in Reel Studio"
              icon={<Timer size={16} />}
            />
            <Stat
              label="Failures"
              value={data.failures.reduce((t, f) => t + f.count, 0)}
              tone={data.failures.length ? 'error' : 'muted'}
              iconTone={data.failures.length ? 'error' : 'ok'}
              icon={<ShieldAlert size={16} />}
            />
          </div>
          {!data.insightsAvailable && (
            <p className="rounded-lg border border-line bg-panel px-3 py-2 text-muted">
              Views and reach need analytics access (one more Facebook login).{' '}
              <button
                type="button"
                className="text-violet-300 hover:underline"
                onClick={() => go('facebook')}
              >
                Grant it in Accounts
              </button>
              . Everything else here comes from your own data.
            </p>
          )}
          <Card title="Posts per day">
            <Bars data={data} />
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={data.insightsAvailable ? 'Best time to post (views)' : 'When you post'}>
              <Heatmap heatmap={data.heatmap} />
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
            <Card title="Top posts">
              {data.topPosts.length ? (
                <ul className="space-y-1.5">
                  {data.topPosts.map((p) => (
                    <li key={`${p.platform}-${p.videoId}`} className="flex items-center gap-2">
                      <PlatformMark platform={p.platform} size={13} />
                      <FileName name={p.filename} className="flex-1" />
                      <span className="tabular-nums text-muted">{p.views.toLocaleString()} views</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted">Needs insights.</p>
              )}
            </Card>
            <Card title="Projects">
              <Table
                head={['Project', 'Parts', 'Facebook', 'Instagram']}
                rows={data.projects.map((p) => [
                  p.project.replace(/^projects\//, ''),
                  p.parts,
                  p.facebook,
                  p.instagram,
                ])}
              />
            </Card>
            <Card title="Failures by reason">
              <Table head={['Reason', 'Count']} rows={data.failures.map((f) => [f.reason, f.count])} />
            </Card>
          </div>
        </div>
      )}
    </div>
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
            className="flex flex-1 flex-col justify-end"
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

function Heatmap({ heatmap }: { heatmap: number[][] }) {
  const max = Math.max(1, ...heatmap.flat())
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
          {row.map((v, h) => (
            <span
              key={h}
              className="aspect-square rounded-[3px]"
              style={{
                background: v ? `rgba(2, 243, 220, ${0.15 + (0.85 * v) / max})` : 'var(--color-raised)',
              }}
              title={`${WEEKDAYS[d]} ${h}:00 · ${v}`}
            />
          ))}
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

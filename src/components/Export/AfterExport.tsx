import { INSTAGRAM_MAX_SECONDS } from '@shared/publishing'
import {
  act,
  durationLimitLabel,
  pub,
  useInstagramMaxSeconds,
  usePublishQuery,
  usePublishStore,
} from '@/store/publishStore'
import type { PlannedJob } from '@/services/exportService'
import { Segmented } from '../ui/controls'
import { PlatformMark } from '../Publish/ui'

/** "After export": send each part to publishing as it finishes, with a caption template and a schedule. */
export function AfterExportSection({ jobs, totalParts }: { jobs: PlannedJob[]; totalParts?: number }) {
  const after = usePublishStore((s) => s.afterExport)
  const set = usePublishStore((s) => s.setAfterExport)
  const setUp = usePublishStore((s) => s.overview?.setUp ?? false)
  const scheduler = usePublishStore((s) => s.scheduler)
  const autopilot = scheduler?.autopilot ?? false
  const templates = usePublishQuery('captionTemplates', {}, { live: 'none', enabled: after.enabled })
  const sets = usePublishQuery('hashtagSets', {}, { live: 'none', enabled: after.enabled })
  const igMax = useInstagramMaxSeconds()
  const tooLong = jobs.filter((j) => j.part.duration > igMax + 0.5).length
  // The first part being exported, numbered as its design will show it.
  const first = jobs[0]?.part
  const sample = after.captionTemplate
    .replaceAll('{part}', String(first?.exportNumber ?? 1))
    .replaceAll('{total}', String(totalParts ?? Math.max(1, jobs.length)))
    .replaceAll('{name}', 'Project')
    .replaceAll('{label}', jobs[0]?.part.name ?? 'Part 1')

  return (
    <section className="border-b border-line px-4 py-3" data-testid="after-export">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          data-testid="after-export-enabled"
          className="accent-accent"
          checked={after.enabled}
          onChange={(e) => set({ enabled: e.target.checked })}
        />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
          After export: send to publishing
        </span>
      </label>
      {after.enabled && (
        <div className="mt-3 space-y-2.5">
          {!setUp && (
            <p className="text-[12px] text-warn">
              Publishing isn’t connected yet: parts are queued now and posted once you connect a Page.
            </p>
          )}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-muted">Caption</span>
              {templates.data && templates.data.length > 0 && (
                <select
                  aria-label="Caption template"
                  className="h-6 rounded border border-line bg-app px-1 text-[12px]"
                  value=""
                  onChange={(e) => {
                    const t = templates.data?.find((x) => String(x.id) === e.target.value)
                    if (t)
                      set({
                        captionTemplate: t.caption,
                        ...(t.hashtags.length ? { hashtags: t.hashtags } : {}),
                      })
                  }}
                >
                  <option value="">Templates…</option>
                  {templates.data.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <textarea
              data-testid="after-export-caption"
              rows={2}
              className="w-full resize-y rounded-md border border-line bg-app px-2 py-1.5 text-[13px] focus:border-faint focus:outline-none"
              value={after.captionTemplate}
              onChange={(e) => set({ captionTemplate: e.target.value })}
            />
            <p className="truncate text-[11px] text-faint">
              {'{part} {total} {name} {label}'} · e.g. “{sample}”
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              aria-label="Hashtags"
              className="h-7 min-w-0 flex-1 rounded-md border border-line bg-app px-2 text-[12px] focus:border-faint focus:outline-none"
              placeholder="#reels #fyp"
              value={after.hashtags.map((h) => `#${h.replace(/^#/, '')}`).join(' ')}
              onChange={(e) =>
                set({
                  hashtags: e.target.value
                    .split(/[\s,]+/)
                    .map((t) => t.replace(/^#+/, ''))
                    .filter(Boolean),
                })
              }
            />
            {sets.data && sets.data.length > 0 && (
              <select
                aria-label="Hashtag set"
                className="h-7 rounded border border-line bg-app px-1 text-[12px]"
                value=""
                onChange={(e) => {
                  const s = sets.data?.find((x) => String(x.id) === e.target.value)
                  if (s) set({ hashtags: s.hashtags })
                }}
              >
                <option value="">Sets…</option>
                {sets.data.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                className="accent-accent"
                checked={after.facebook}
                onChange={(e) => set({ facebook: e.target.checked })}
              />
              <PlatformMark platform="facebook" /> Facebook
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                className="accent-accent"
                checked={after.instagram}
                onChange={(e) => set({ instagram: e.target.checked })}
              />
              <PlatformMark platform="instagram" /> Instagram
            </label>
          </div>
          {after.instagram && tooLong > 0 && (
            <p className="text-[12px] text-warn" data-testid="after-export-too-long">
              {tooLong} part(s) are longer than {durationLimitLabel(igMax)}: they go to Facebook only.
              {igMax === INSTAGRAM_MAX_SECONDS &&
                ' Set up video storage (Publish → Instagram) to post them on Instagram too.'}
            </p>
          )}
          <Segmented
            value={after.schedule}
            onChange={(schedule) => set({ schedule })}
            options={[
              { value: 'next-slots', label: 'Next free slots' },
              { value: 'from-date', label: 'From a date' },
              { value: 'draft', label: 'Keep unscheduled' },
            ]}
          />
          {after.schedule === 'from-date' && (
            <input
              type="date"
              aria-label="Start date"
              className="h-7 rounded-md border border-line bg-app px-2 text-[12px]"
              value={after.fromDate ?? ''}
              onChange={(e) => set({ fromDate: e.target.value || null })}
            />
          )}
          {after.facebook && after.schedule !== 'draft' && (
            <label className="flex items-start gap-2 rounded-md border border-line bg-app/60 p-2 text-[12px]">
              <input
                type="checkbox"
                data-testid="after-export-autopilot"
                className="mt-0.5 accent-accent"
                checked={autopilot}
                disabled={!scheduler}
                onChange={(e) =>
                  void act(
                    pub('setScheduler', { autopilot: e.target.checked }),
                    e.target.checked ? 'Autopilot on' : 'Autopilot off',
                  )
                }
              />
              <span>
                <span className="font-medium">Send to Facebook automatically</span>
                <span className="block text-faint">
                  Autopilot: each planned part goes to Facebook in the background, and Facebook posts it at
                  its time (even with the app closed). Off: you send them with Publish plan.
                </span>
              </span>
            </label>
          )}
          <p className="text-[11px] text-faint">
            Each part joins the Publish queue as soon as it finishes. Instagram posts by itself at its time
            once planned (while background publishing runs).
          </p>
        </div>
      )}
    </section>
  )
}

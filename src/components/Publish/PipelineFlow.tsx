import type { CSSProperties, ReactNode } from 'react'
import { CalendarClock, CloudUpload, Hourglass, Inbox, Radio } from 'lucide-react'
import type { Overview, PipelineStage } from '@shared/publishing'
import { useCountUp } from '../Home/effects'
import { PlatformMark } from './ui'

const STAGES: Record<PipelineStage['key'], { label: string; icon: ReactNode; hint: string }> = {
  library: { label: 'Unplanned', icon: <Inbox size={18} />, hint: 'in the library, no time yet' },
  scheduled: { label: 'Planned', icon: <CalendarClock size={18} />, hint: 'have a time' },
  uploading: { label: 'Uploading', icon: <CloudUpload size={18} />, hint: 'being sent now' },
  processing: { label: 'On Meta', icon: <Hourglass size={18} />, hint: 'scheduled or processing on Meta' },
  live: { label: 'Live', icon: <Radio size={18} />, hint: 'posted' },
}

/**
 * The publishing pipeline as a live flow: five stages joined by tracks. Packets travel along a track
 * while the stage before it holds posts; stages holding posts glow, the busiest one pulses.
 */
export function PipelineFlow({ overview }: { overview: Overview }) {
  const stages = overview.pipeline
  const totals = stages.map((s) => s.facebook + s.instagram)
  const busiest = totals.indexOf(Math.max(...totals))
  return (
    // Stage, track, stage, … in one grid row: stages keep their width and tracks share the rest, so it
    // always fits without a scroll box (which would clip the glows and pulses).
    <div
      className="grid items-start px-1 pb-1 pt-2"
      style={{
        gridTemplateColumns: `repeat(${stages.length - 1}, minmax(84px, auto) minmax(12px, 1fr)) minmax(84px, auto)`,
      }}
      data-testid="pipeline-flow"
    >
      {stages.flatMap((s, i) => [
        <StageNode key={s.key} stage={s} active={totals[i]! > 0} hot={totals[i]! > 0 && i === busiest} />,
        ...(i < stages.length - 1
          ? [<Track key={`${s.key}-track`} moving={totals[i]! > 0} count={totals[i]!} index={i} />]
          : []),
      ])}
    </div>
  )
}

function StageNode({ stage, active, hot }: { stage: PipelineStage; active: boolean; hot: boolean }) {
  const meta = STAGES[stage.key]
  const fb = useCountUp(stage.facebook)
  const ig = useCountUp(stage.instagram)
  const total = useCountUp(stage.facebook + stage.instagram)
  const live = stage.key === 'live'
  return (
    <div
      className="flex min-w-0 flex-col items-center px-1 text-center"
      title={`${meta.label}: ${meta.hint}`}
    >
      <span
        className={`relative flex h-14 w-14 items-center justify-center rounded-2xl border transition-all duration-500 ${
          active
            ? live
              ? 'border-info/50 bg-info/15 text-info shadow-[0_0_26px_-4px_rgba(34,211,238,0.7)]'
              : 'border-accent/50 bg-accent/15 text-violet-200 shadow-[0_0_26px_-4px_rgba(139,92,246,0.75)]'
            : 'border-line bg-app/50 text-faint'
        } ${hot ? 'stage-hot' : ''}`}
      >
        {meta.icon}
        {active && (
          // Its own positioned box: .status-dot sets `position` itself, overriding `absolute`.
          <span className="absolute -right-1 -top-1 flex">
            <span
              className={`status-dot ${live ? 'text-info' : 'text-accent'}`}
              data-live={hot ? 'true' : undefined}
            />
          </span>
        )}
      </span>
      <span className={`digits mt-2.5 text-[22px] font-semibold leading-none ${active ? '' : 'text-faint'}`}>
        {total}
      </span>
      <span className="mt-1 whitespace-nowrap text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
        {meta.label}
      </span>
      <span className="mt-1.5 flex items-center gap-2 text-[11px] tabular-nums text-faint">
        <span className="flex items-center gap-1">
          <PlatformMark platform="facebook" size={11} /> {fb}
        </span>
        <span className="flex items-center gap-1">
          <PlatformMark platform="instagram" size={11} /> {ig}
        </span>
      </span>
    </div>
  )
}

/** The link between two stages; packets flow while the stage before it holds posts. */
function Track({ moving, count, index }: { moving: boolean; count: number; index: number }) {
  const packets = moving ? Math.min(3, count) : 0
  return (
    <div className="relative mx-1 mt-[27px] h-[2px]">
      <div className={`absolute inset-0 rounded-full ${moving ? 'track-flow' : 'bg-line'}`} />
      {Array.from({ length: packets }, (_, p) => (
        <span
          key={p}
          className="track-packet absolute top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-white"
          style={{ animationDelay: `${(p * 2.4) / packets + index * 0.3}s` } as CSSProperties}
        />
      ))}
    </div>
  )
}

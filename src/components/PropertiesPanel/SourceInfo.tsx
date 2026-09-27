import type { ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'
import type { SourceVideo } from '@/models/project'
import { formatTimecode, fpsValue } from '@/utils/time'
import { Field } from '../ui/Panel'

function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`
  return `${(bytes / 1e6).toFixed(1)} MB`
}

export function SourceInfo({ source }: { source: SourceVideo }) {
  const fps = fpsValue(source.fps)
  const name = source.path.split('/').pop()

  return (
    <div data-testid="source-info">
      <p className="mb-2 truncate font-medium" title={source.path}>
        {name}
      </p>
      <Field label="Resolution">
        <span className="font-mono">
          {source.width} × {source.height}
        </span>
      </Field>
      <Field label="Frame rate">
        <span className="font-mono" title={`${source.fps.num}/${source.fps.den}`}>
          {Number(fps.toFixed(3))} fps
        </span>
      </Field>
      <Field label="Duration">
        <span className="font-mono">{formatTimecode(source.duration)}</span>
      </Field>
      <Field label="Frames">
        <span className="font-mono" data-testid="source-frames">
          {source.frameCount.toLocaleString('en-US')}
        </span>
      </Field>
      <Field label="Codec">
        <span className="font-mono">{source.videoCodec}</span>
      </Field>
      <Field label="Color">
        <span className="font-mono">
          {source.colorSpace}
          {source.colorRange !== 'unknown' ? ` · ${source.colorRange}` : ''}
        </span>
      </Field>
      <Field label="Audio">
        <span>{source.hasAudio ? 'Yes' : 'None'}</span>
      </Field>
      <Field label="Size">
        <span className="font-mono">{formatBytes(source.sizeBytes)}</span>
      </Field>
      {source.isVfr && (
        <Warning>
          Variable frame rate detected. Splits snap to a {Number(fps.toFixed(3))} fps grid and export is
          constant frame rate.
        </Warning>
      )}
      {source.hdr && (
        <p className="mt-2 rounded-md border border-line bg-raised p-2 text-muted" data-testid="hdr-note">
          HDR ({source.hdr.toUpperCase()}) video: converted to standard colour for the preview and every
          export, so it looks right on phones and social apps.
        </p>
      )}
      {source.colorSpace === 'bt2020' && !source.hdr && (
        <Warning>
          Wide-gamut (BT.2020) video: colours are converted as BT.709 and may look slightly off.
        </Warning>
      )}
    </div>
  )
}

function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="mt-2 flex gap-2 rounded-md border border-warn/30 bg-warn/10 p-2 text-warn">
      <TriangleAlert size={14} className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  )
}

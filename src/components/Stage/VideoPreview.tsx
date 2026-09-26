import { useEffect, useRef, useState } from 'react'
import type { Rect } from '@/models/geometry'
import type { SourceVideo } from '@/models/project'
import { platform } from '@/platform'
import { player } from '@/services/player'
import { usePlaybackStore } from '@/store/playbackStore'

const MEDIA_ERRORS: Record<number, string> = {
  1: 'Loading was aborted.',
  2: 'A read error occurred while loading the video.',
  3: 'The video could not be decoded.',
  4: "This video's format or codec can't be played in the preview.",
}

export function VideoPreview({ source, rect }: { source: SourceVideo; rect: Rect }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState<string | null>(null)
  const volume = usePlaybackStore((s) => s.volume)
  const muted = usePlaybackStore((s) => s.muted)
  const { path, frameCount } = source
  const { num, den } = source.fps

  useEffect(() => {
    const el = ref.current
    if (!el) return
    setError(null)
    const detach = player.attach(el, { num, den }, frameCount)
    player.setVolume(usePlaybackStore.getState().volume, usePlaybackStore.getState().muted)
    return detach
  }, [path, num, den, frameCount])

  useEffect(() => player.setVolume(volume, muted), [volume, muted])

  const style = { left: rect.x, top: rect.y, width: rect.width, height: rect.height }
  return (
    <>
      <video
        ref={ref}
        data-testid="preview-video"
        src={platform.mediaUrl(path)}
        crossOrigin="anonymous"
        preload="auto"
        playsInline
        className="absolute bg-black"
        style={style}
        onError={(e) =>
          setError(MEDIA_ERRORS[e.currentTarget.error?.code ?? 0] ?? 'The video failed to load.')
        }
      />
      {error && (
        <div className="absolute flex items-center justify-center bg-black/80 p-16 text-center" style={style}>
          <p className="text-[40px] leading-snug text-warn">{error}</p>
        </div>
      )}
    </>
  )
}

import { useEffect, useRef } from 'react'
import type { Rect } from '@/models/geometry'
import type { SourceVideo } from '@/models/project'
import { platform } from '@/platform'
import { player } from '@/services/player'
import { usePlaybackStore } from '@/store/playbackStore'
import { ensurePreview, fallBackToCopy, usePreviewStore } from '@/store/previewStore'

/** The preview <video>: streams the original, or its preview copy when the original can't play here. */
export function VideoPreview({ source, rect }: { source: SourceVideo; rect: Rect }) {
  const ref = useRef<HTMLVideoElement>(null)
  const volume = usePlaybackStore((s) => s.volume)
  const muted = usePlaybackStore((s) => s.muted)
  const entry = usePreviewStore((s) => s.byPath[source.path])
  const { path, frameCount } = source
  const { num, den } = source.fps
  const src =
    entry?.state === 'direct'
      ? platform.mediaUrl(path)
      : entry?.state === 'ready' && entry.proxyPath
        ? platform.mediaUrl(entry.proxyPath)
        : undefined

  useEffect(() => void ensurePreview(path), [path])

  // Before the preview has anything to show, so the timeline works while a copy is made.
  useEffect(() => player.setVideo({ num, den }, frameCount), [path, num, den, frameCount])

  useEffect(() => {
    const el = ref.current
    if (!el || !src) return
    const detach = player.attach(el)
    player.setVolume(usePlaybackStore.getState().volume, usePlaybackStore.getState().muted)
    return detach
  }, [src])

  useEffect(() => player.setVolume(volume, muted), [volume, muted])

  return (
    <video
      ref={ref}
      data-testid="preview-video"
      data-preview={entry?.state ?? 'checking'}
      src={src}
      crossOrigin="anonymous"
      preload="auto"
      playsInline
      className="absolute bg-black"
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      onError={() => fallBackToCopy(path)}
    />
  )
}

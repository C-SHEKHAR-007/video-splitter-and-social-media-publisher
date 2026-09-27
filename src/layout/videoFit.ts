import type { Rect, Size } from '@/models/geometry'

export type VideoFitMode = 'fit' | 'fill' | 'actual'

/**
 * Where the video goes on the canvas for a fit mode, keeping its aspect ratio:
 * fit = whole video visible (letterboxed), fill = canvas covered (edges cropped), actual = 1 video px per canvas px.
 */
export function fitVideo(video: Size, canvas: Size, mode: VideoFitMode): Rect {
  const scale =
    mode === 'actual'
      ? 1
      : mode === 'fit'
        ? Math.min(canvas.width / video.width, canvas.height / video.height)
        : Math.max(canvas.width / video.width, canvas.height / video.height)
  const width = Math.round(video.width * scale)
  const height = Math.round(video.height * scale)
  return {
    x: Math.round((canvas.width - width) / 2),
    y: Math.round((canvas.height - height) / 2),
    width,
    height,
  }
}

/** Keeps a rect's centre and width but corrects its height to the video's aspect ratio. */
export function withAspect(rect: Rect, video: Size): Rect {
  const height = Math.round((rect.width * video.height) / video.width)
  return { x: rect.x, y: Math.round(rect.y + (rect.height - height) / 2), width: rect.width, height }
}

/** Centres a rect on the canvas without changing its size. */
export function centerRect(rect: Rect, canvas: Size): Rect {
  return {
    ...rect,
    x: Math.round((canvas.width - rect.width) / 2),
    y: Math.round((canvas.height - rect.height) / 2),
  }
}

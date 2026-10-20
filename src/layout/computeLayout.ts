import type { Insets, Rect, Size } from '@/models/geometry'
import type { Project } from '@/models/project'
import { even } from '@/utils/math'

export interface Layout {
  /** Canvas px → output px. */
  scale: number
  width: number
  height: number
  video: Rect
  /** The canvas areas above and below the video (empty when the video reaches the edge). */
  zones: { top: Rect; bottom: Rect }
  safe: Insets
}

/** Largest source-aspect rect that fits inside the box, centred, with even dimensions. */
export function containRect(srcWidth: number, srcHeight: number, box: Rect): Rect {
  const scale = Math.min(box.width / srcWidth, box.height / srcHeight)
  const width = even(srcWidth * scale)
  const height = even(srcHeight * scale)
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height }
}

/** Output size for the project's canvas and export scale (even numbers). */
export function outputSize(project: Pick<Project, 'canvas' | 'export'>): Size {
  const s = project.export.outputScale
  const width = even(project.canvas.width * s)
  // Height follows the width's actual scale, so layers and video land at the same relative position.
  return { width, height: even((project.canvas.height * width) / project.canvas.width) }
}

/**
 * The single layout function for the preview (canvas size) and every export size (PLAN §4, fix A4).
 * Returns null until a source video is loaded.
 */
export function computeLayout(
  project: Pick<Project, 'source' | 'videoFrame' | 'canvas'>,
  outWidth: number,
  outHeight: number,
): Layout | null {
  const { source, videoFrame: vf, canvas } = project
  if (!source) return null

  const scale = outWidth / canvas.width
  const video = {
    x: even(vf.x * scale),
    y: even(vf.y * scale),
    width: Math.max(2, even(vf.width * scale)),
    height: Math.max(2, even(vf.height * scale)),
  }
  const top = Math.max(0, Math.min(outHeight, video.y))
  const bottom = Math.max(0, Math.min(outHeight, video.y + video.height))
  const s = canvas.safeArea
  return {
    scale,
    width: outWidth,
    height: outHeight,
    video,
    zones: {
      top: { x: 0, y: 0, width: outWidth, height: top },
      bottom: { x: 0, y: bottom, width: outWidth, height: outHeight - bottom },
    },
    safe: {
      top: Math.round(s.top * scale),
      right: Math.round(s.right * scale),
      bottom: Math.round(s.bottom * scale),
      left: Math.round(s.left * scale),
    },
  }
}

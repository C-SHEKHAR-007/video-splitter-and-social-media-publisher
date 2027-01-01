import { layerRect } from '@/layout/anchors'
import { computeLayout } from '@/layout/computeLayout'
import type { ExportSettings } from '@/models/export'
import type { Project } from '@/models/project'

/** Rough H.264 bitrates for a 1080×1920 (≈2 MP) frame (Mbit/s), for the disk-space estimate. */
const MBPS: Record<ExportSettings['quality'], number> = { fast: 5, balanced: 6.5, high: 9 }

export function estimateBytes(
  settings: ExportSettings,
  seconds: number,
  canvas: { width: number; height: number },
  /** Source frame rate, used when the export keeps it (settings.fps === 'source'). */
  sourceFps?: number,
): number {
  // Bitrate grows roughly with pixel count.
  const scale = (canvas.width * canvas.height * settings.outputScale ** 2) / (1080 * 1920)
  const fps = settings.fps === 'source' ? (sourceFps ?? 30) : settings.fps
  const fpsScale = fps > 40 ? 1.5 : 1
  const video = MBPS[settings.quality] * scale * fpsScale
  const audio = settings.includeAudio ? 0.128 : 0
  return Math.round(((video + audio) * 1e6 * seconds) / 8)
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`
}

/** Layers whose box crosses into the safe-area margins (PLAN §4, fix P1). Empty when the guide is off. */
export function safeAreaIntrusions(project: Project): string[] {
  const { canvas } = project
  if (!canvas.safeAreaEnabled) return []
  const layout = computeLayout(project, canvas.width, canvas.height)
  const s = canvas.safeArea
  return project.layers
    .filter((l) => {
      if (!l.visible) return false
      const r = layerRect(l, layout, canvas)
      return (
        r.x < s.left ||
        r.y < s.top ||
        r.x + r.width > canvas.width - s.right ||
        r.y + r.height > canvas.height - s.bottom
      )
    })
    .map((l) => l.name)
}

/** Visible layers that lie entirely outside the canvas (a turned layer counts by the box around it). */
export function layersOffCanvas(project: Project): string[] {
  const { canvas } = project
  const layout = computeLayout(project, canvas.width, canvas.height)
  return project.layers
    .filter((l) => {
      if (!l.visible) return false
      const r = layerRect(l, layout, canvas)
      const a = (l.rotation * Math.PI) / 180
      const halfW = (Math.abs(r.width * Math.cos(a)) + Math.abs(r.height * Math.sin(a))) / 2
      const halfH = (Math.abs(r.width * Math.sin(a)) + Math.abs(r.height * Math.cos(a))) / 2
      const x = r.x + r.width / 2
      const y = r.y + r.height / 2
      return x + halfW <= 0 || y + halfH <= 0 || x - halfW >= canvas.width || y - halfH >= canvas.height
    })
    .map((l) => l.name)
}

/** True when no part of the video lands on the canvas (the export would have no picture to place). */
export function videoOffCanvas(project: Project): boolean {
  const v = project.videoFrame
  const { width, height } = project.canvas
  return v.x >= width || v.y >= height || v.x + v.width <= 0 || v.y + v.height <= 0
}

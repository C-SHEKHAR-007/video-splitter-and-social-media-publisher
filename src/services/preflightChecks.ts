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
): number {
  // Bitrate grows roughly with pixel count.
  const scale = (canvas.width * canvas.height * settings.outputScale ** 2) / (1080 * 1920)
  const fpsScale = settings.fps === 60 ? 1.5 : 1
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

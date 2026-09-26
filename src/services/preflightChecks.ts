import { layerRect } from '@/layout/anchors'
import { computeLayout } from '@/layout/computeLayout'
import { DESIGN_HEIGHT, DESIGN_WIDTH } from '@/models/geometry'
import type { ExportSettings } from '@/models/export'
import type { Project } from '@/models/project'

/** Rough H.264 bitrates at 1080×1920 (Mbit/s), for the disk-space estimate. */
const MBPS: Record<ExportSettings['quality'], number> = { fast: 5, balanced: 6.5, high: 9 }

export function estimateBytes(settings: ExportSettings, seconds: number): number {
  const scale = settings.resolution === '720x1280' ? 0.5 : 1
  const fpsScale = settings.fps === 60 ? 1.5 : 1
  const video = MBPS[settings.quality] * scale * fpsScale
  const audio = settings.includeAudio ? 0.128 : 0
  return Math.round(((video + audio) * 1e6 * seconds) / 8)
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`
}

/** Layers whose box crosses into the safe-area margins (PLAN §4, fix P1). */
export function safeAreaIntrusions(project: Project): string[] {
  const layout = computeLayout(project, DESIGN_WIDTH, DESIGN_HEIGHT)
  const s = project.canvas.safeArea
  return project.layers
    .filter((l) => {
      if (!l.visible) return false
      const r = layerRect(l, layout)
      return (
        r.x < s.left ||
        r.y < s.top ||
        r.x + r.width > DESIGN_WIDTH - s.right ||
        r.y + r.height > DESIGN_HEIGHT - s.bottom
      )
    })
    .map((l) => l.name)
}

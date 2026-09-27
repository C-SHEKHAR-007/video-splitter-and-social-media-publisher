import type { Project } from '@/models/project'
import { templateSchema, type Template } from '@/models/template'
import { createId } from '@/utils/ids'

export function templateFromProject(project: Project, name: string): Template {
  const used = new Set(project.layers.flatMap((l) => (l.type === 'image' ? [l.assetId] : [])))
  if (project.canvas.background.type === 'image') used.add(project.canvas.background.assetId)
  return structuredClone({
    format: 'reel-studio-template',
    schemaVersion: 2,
    id: createId(),
    name: name.trim() || 'Untitled template',
    canvas: project.canvas,
    videoFrame: project.videoFrame,
    layers: project.layers,
    assets: Object.fromEntries(Object.entries(project.assets).filter(([id]) => used.has(id))),
  })
}

/** v1 templates were always 9:16 with the safe area on, and positioned the video by scale/offset. */
function upgradeTemplate(raw: Record<string, unknown>): Record<string, unknown> {
  if (raw['schemaVersion'] !== 1) return raw
  const canvas = { ...(raw['canvas'] as Record<string, unknown>), preset: '9:16', safeAreaEnabled: true }
  return { ...raw, schemaVersion: 2, canvas, videoFrame: null }
}

export function parseTemplate(text: string): Template {
  const parsed = templateSchema.safeParse(upgradeTemplate(JSON.parse(text) as Record<string, unknown>))
  if (!parsed.success) throw new Error('Not a valid Reel Studio template')
  return parsed.data as Template
}

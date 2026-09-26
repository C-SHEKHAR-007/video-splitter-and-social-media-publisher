import type { Project } from '@/models/project'
import { templateSchema, type Template } from '@/models/template'
import { createId } from '@/utils/ids'

export function templateFromProject(project: Project, name: string): Template {
  const used = new Set(project.layers.flatMap((l) => (l.type === 'image' ? [l.assetId] : [])))
  if (project.canvas.background.type === 'image') used.add(project.canvas.background.assetId)
  return structuredClone({
    format: 'reel-studio-template',
    schemaVersion: 1,
    id: createId(),
    name: name.trim() || 'Untitled template',
    canvas: project.canvas,
    videoFrame: project.videoFrame,
    layers: project.layers,
    assets: Object.fromEntries(Object.entries(project.assets).filter(([id]) => used.has(id))),
  })
}

export function parseTemplate(text: string): Template {
  const parsed = templateSchema.safeParse(JSON.parse(text))
  if (!parsed.success) throw new Error('Not a valid Reel Studio template')
  return parsed.data as Template
}

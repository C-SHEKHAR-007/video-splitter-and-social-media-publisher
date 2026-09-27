import type { ZodError } from 'zod'
import { containRect } from '@/layout/computeLayout'
import { even } from '@/utils/math'
import { SCHEMA_VERSION, type Project } from './project'
import { projectSchema } from './projectSchema'

export class ProjectFormatError extends Error {}

function describe(error: ZodError): string {
  const issue = error.issues[0]
  return issue ? `${issue.path.join('.') || 'file'}: ${issue.message}` : 'invalid data'
}

type Json = Record<string, unknown>

/**
 * v1 → v2: the canvas was always 1080×1920 with the video placed by {scale, offsetX, offsetY};
 * v2 has a free canvas (with a preset), an explicit video rect, an optional safe area and an output scale.
 */
function v1ToV2(p: Json): Json {
  const canvas = { ...(p['canvas'] as Json) }
  canvas['preset'] = '9:16'
  canvas['safeAreaEnabled'] = true // v1 designs were made against the safe area

  const source = p['source'] as { width: number; height: number } | null
  const vf = (p['videoFrame'] ?? { scale: 1, offsetX: 0, offsetY: 0 }) as {
    scale: number
    offsetX: number
    offsetY: number
  }
  let videoFrame = { x: 0, y: 656, width: 1080, height: 608 }
  if (source) {
    // The v1 layout formula at 1080×1920.
    const base = containRect(source.width, source.height, { x: 0, y: 0, width: 1080, height: 1920 })
    const width = even(base.width * vf.scale)
    const height = even(base.height * vf.scale)
    videoFrame = {
      x: even((1080 - width) / 2 + vf.offsetX),
      y: even((1920 - height) / 2 + vf.offsetY),
      width,
      height,
    }
  }

  const exp = { ...(p['export'] as Json) }
  exp['outputScale'] = exp['resolution'] === '720x1280' ? 2 / 3 : 1
  delete exp['resolution']

  return { ...p, schemaVersion: 2, canvas, videoFrame, export: exp }
}

/** Brings any saved project up to the current schema and validates it (PLAN §5). */
export function migrateProject(raw: unknown): Project {
  if (typeof raw !== 'object' || raw === null) throw new ProjectFormatError('Not a Reel Studio project')
  const version = (raw as { schemaVersion?: unknown }).schemaVersion
  if (typeof version !== 'number')
    throw new ProjectFormatError('Not a Reel Studio project (no schemaVersion)')
  if (version > SCHEMA_VERSION)
    throw new ProjectFormatError(`This project was made by a newer Reel Studio (format ${version})`)

  let data = raw as Json
  if (version === 1) data = v1ToV2(data)

  const parsed = projectSchema.safeParse(data)
  if (!parsed.success) throw new ProjectFormatError(`The project file is damaged: ${describe(parsed.error)}`)
  const project = parsed.data as Project
  // Keep invariants the editor relies on.
  project.splits = [...new Set(project.splits)].sort((a, b) => a - b)
  if (project.source) project.splits = project.splits.filter((f) => f < project.source!.frameCount)
  return project
}

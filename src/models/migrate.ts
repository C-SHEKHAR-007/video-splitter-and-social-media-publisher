import type { ZodError } from 'zod'
import { SCHEMA_VERSION, type Project } from './project'
import { projectSchema } from './projectSchema'

export class ProjectFormatError extends Error {}

function describe(error: ZodError): string {
  const issue = error.issues[0]
  return issue ? `${issue.path.join('.') || 'file'}: ${issue.message}` : 'invalid data'
}

/**
 * Brings any saved project up to the current schema and validates it (PLAN §5).
 * v1 is current; a future v2 adds a step here that rewrites v1 data before validation.
 */
export function migrateProject(raw: unknown): Project {
  if (typeof raw !== 'object' || raw === null) throw new ProjectFormatError('Not a Reel Studio project')
  const version = (raw as { schemaVersion?: unknown }).schemaVersion
  if (typeof version !== 'number')
    throw new ProjectFormatError('Not a Reel Studio project (no schemaVersion)')
  if (version > SCHEMA_VERSION)
    throw new ProjectFormatError(`This project was made by a newer Reel Studio (format ${version})`)

  const parsed = projectSchema.safeParse(raw)
  if (!parsed.success) throw new ProjectFormatError(`The project file is damaged: ${describe(parsed.error)}`)
  const project = parsed.data as Project
  // Keep invariants the editor relies on.
  project.splits = [...new Set(project.splits)].sort((a, b) => a - b)
  if (project.source) project.splits = project.splits.filter((f) => f < project.source!.frameCount)
  return project
}

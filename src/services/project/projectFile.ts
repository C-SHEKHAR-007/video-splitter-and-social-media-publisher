import { migrateProject, ProjectFormatError } from '@/models/migrate'
import type { Project } from '@/models/project'

/** Project files are JSON with their own extension, so the file manager can associate them. */
export const PROJECT_EXTENSION = 'reelproj'
export const PROJECT_FILTERS = [{ name: 'Reel Studio project', extensions: ['reelproj', 'json'] }]

interface ProjectFile {
  format: 'reel-studio-project'
  savedAt: string
  project: Project
}

export function serializeProject(project: Project): string {
  const file: ProjectFile = { format: 'reel-studio-project', savedAt: new Date().toISOString(), project }
  return JSON.stringify(file)
}

export function parseProjectFile(text: string): Project {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new ProjectFormatError('The file is not valid JSON')
  }
  const file = data as Partial<ProjectFile>
  if (file.format !== 'reel-studio-project') throw new ProjectFormatError('Not a Reel Studio project file')
  return migrateProject(file.project)
}

export function defaultProjectName(project: Project): string {
  const stem = project.name.replace(/[/\\:*?"<>|]/g, '_').trim() || 'Untitled'
  return `${stem}.${PROJECT_EXTENSION}`
}

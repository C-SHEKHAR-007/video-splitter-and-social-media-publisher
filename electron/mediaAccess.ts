import { resolve } from 'node:path'
import { isInWorkspace } from './engine/workspace'

// Paths the user picked this session, plus the workspace. The media protocol and probe only serve these (PLAN §9).
const allowed = new Set<string>()

export const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm', 'mkv']

export function isVideoPath(path: string): boolean {
  return VIDEO_EXTENSIONS.includes(path.toLowerCase().split('.').pop() ?? '')
}

export function allowMediaPath(path: string): void {
  allowed.add(resolve(path))
}

export function isMediaPathAllowed(path: string): boolean {
  return allowed.has(resolve(path)) || isInWorkspace(path)
}

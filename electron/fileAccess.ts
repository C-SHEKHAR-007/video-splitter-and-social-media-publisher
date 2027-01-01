import { basename, resolve, sep } from 'node:path'
import { PROJECT_FILE } from '@shared/workspace'
import { appRoot } from './engine/appDirs'
import { isInWorkspace } from './engine/workspace'

// Project files the user picked (open/save dialogs) this session; plus the app's own folders.
const picked = new Set<string>()

export function allowFilePath(path: string): void {
  picked.add(resolve(path))
}

/** Pure: `path` with the first extension added when it has none of them ("copy" → "copy.reelproj"). */
export function withExtension(path: string, extensions: string[]): string {
  const known = extensions.some((e) => path.toLowerCase().endsWith(`.${e.toLowerCase()}`))
  return known || !extensions[0] || extensions[0] === '*' ? path : `${path}.${extensions[0]}`
}

export function isInAppDir(path: string, dir: 'templates' | 'autosave'): boolean {
  const root = resolve(appRoot(), dir) + sep
  return resolve(path).startsWith(root)
}

/**
 * The renderer may read/write only dialog-picked files, files in the app's own folders, and project files
 * in the workspace (PLAN §9). Nothing else in the workspace (videos, exports) is writable from the page.
 */
export function isFilePathAllowed(path: string): boolean {
  const abs = resolve(path)
  return (
    picked.has(abs) ||
    isInAppDir(abs, 'templates') ||
    isInAppDir(abs, 'autosave') ||
    (isInWorkspace(abs) && basename(abs) === PROJECT_FILE)
  )
}

import { resolve, sep } from 'node:path'
import { appRoot } from './engine/appDirs'

// Project files the user picked (open/save dialogs) this session; plus the app's own folders.
const picked = new Set<string>()

export function allowFilePath(path: string): void {
  picked.add(resolve(path))
}

export function isInAppDir(path: string, dir: 'templates' | 'autosave'): boolean {
  const root = resolve(appRoot(), dir) + sep
  return resolve(path).startsWith(root)
}

/** The renderer may read/write only dialog-picked files and files in the app's own folders (PLAN §9). */
export function isFilePathAllowed(path: string): boolean {
  const abs = resolve(path)
  return picked.has(abs) || isInAppDir(abs, 'templates') || isInAppDir(abs, 'autosave')
}

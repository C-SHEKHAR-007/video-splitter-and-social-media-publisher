import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { appRoot } from './appDirs'
import { writeAtomic } from './cacheFiles'

export interface AppConfig {
  ffmpegPath?: string
  ffprobePath?: string
  /** The workspace folder, when the user moved it from the default. */
  workspaceRoot?: string
  /** Keep publishing in the tray when the window closes (default on). */
  publishingBackground?: boolean
  /** Start in the tray at login. */
  startAtLogin?: boolean
  /** Dark, light, or follow the system. */
  theme?: 'dark' | 'light' | 'system'
}

const file = () => join(appRoot(), 'config.json')

export function readConfig(): AppConfig {
  try {
    return JSON.parse(readFileSync(file(), 'utf8')) as AppConfig
  } catch {
    return {}
  }
}

let writing: Promise<void> = Promise.resolve()

/**
 * Merges a change into config.json. Changes go one at a time and the file is replaced atomically, so a
 * read never sees it half-written and two changes at once never lose each other (the workspace folder,
 * ffmpeg path and theme live here).
 */
export function updateConfig(patch: AppConfig): Promise<void> {
  const run = writing.then(async () => {
    await mkdir(appRoot(), { recursive: true })
    await writeAtomic(file(), JSON.stringify({ ...readConfig(), ...patch }, null, 1))
  })
  writing = run.catch(() => undefined)
  return run
}

import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { appRoot } from './appDirs'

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

export async function updateConfig(patch: AppConfig): Promise<void> {
  await mkdir(appRoot(), { recursive: true })
  await writeFile(file(), JSON.stringify({ ...readConfig(), ...patch }, null, 1))
}

import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export type AppDir = 'autosave' | 'templates' | 'tmp' | 'thumbs' | 'proxies' | 'analysis'

export function appRoot(): string {
  return process.env['REEL_HOME'] || join(homedir(), '.reel-studio')
}

export async function appDir(name: AppDir): Promise<string> {
  const dir = join(appRoot(), name)
  await mkdir(dir, { recursive: true })
  return dir
}

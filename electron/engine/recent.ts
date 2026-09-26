import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { appRoot } from './appDirs'
import { mkdir } from 'node:fs/promises'

const MAX = 10
const file = () => join(appRoot(), 'recent.json')

export async function listRecent(): Promise<string[]> {
  try {
    const list = JSON.parse(await readFile(file(), 'utf8')) as unknown
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string' && existsSync(p)) : []
  } catch {
    return []
  }
}

export async function addRecent(path: string): Promise<void> {
  const list = [path, ...(await listRecent()).filter((p) => p !== path)].slice(0, MAX)
  await mkdir(appRoot(), { recursive: true })
  await writeFile(file(), JSON.stringify(list, null, 1))
}

import { readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { appDir, type AppDir } from './appDirs'

/** Writes then renames, so a crash mid-write never leaves a truncated cache file that would be trusted later. */
let seq = 0
export async function writeAtomic(path: string, data: string | Uint8Array): Promise<void> {
  const tmp = `${path}.${process.pid}.${Date.now()}.${seq++}.tmp`
  await writeFile(tmp, data)
  await rename(tmp, path)
}

/** Marks a cache file as used (eviction keeps recently used files). */
export async function touch(path: string): Promise<void> {
  const now = new Date()
  await utimes(path, now, now).catch(() => {})
}

const DAY = 24 * 60 * 60 * 1000

/** Deletes cache files not used for `maxAgeDays` (and stray .tmp files). Returns bytes freed. */
export async function evictStale(dirs: AppDir[], maxAgeDays = 60): Promise<number> {
  let freed = 0
  const cutoff = Date.now() - maxAgeDays * DAY
  for (const name of dirs) {
    const dir = await appDir(name)
    for (const entry of await readdir(dir)) {
      const path = join(dir, entry)
      const s = await stat(path).catch(() => null)
      if (!s?.isFile()) continue
      if (entry.endsWith('.tmp') || s.mtimeMs < cutoff) {
        freed += s.size
        await rm(path, { force: true })
      }
    }
  }
  return freed
}
